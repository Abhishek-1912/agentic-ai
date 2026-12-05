// The whole pipeline: failed run → reproduce → diagnose → approve → fix → verify everything → approve the result.
import { execFileSync } from 'node:child_process';
import { parseAnswer } from '../../shared/approval.js';
import { clip } from '../../shared/exec.js';
import { approveChanges, describeChanges, KEEP_PROMPT } from '../../shared/review.js';
import { requireCleanGit } from '../../shared/workspace.js';
import { missingTools, SIDES } from './checks.js';
import { diagnose } from './diagnose.js';
import { fixBuild } from './fix.js';
import { readLog, redact } from './logs.js';
import { workspaceFor } from './workspace.js';

// Ctrl+C, `kill`, and closing the terminal, with their usual exit codes.
const STOP_SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const INSTALL = 'Install dependencies';
const NPM_HELP = 'The frontend job failed while installing packages. This agent does not edit package.json or the lock file.\nTry: npm --prefix sample-app/frontend ci';

const head = (project) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Which jobs failed, from GitHub's own answer or from the columns of a saved log. */
function failedJobs({ run, logText }) {
  if (run) return run.failed.map((f) => ({ job: f.job, steps: [f.step] }));
  return readLog(logText).jobs.map((j) => ({ job: j.name, steps: j.steps }));
}

function choose(jobs) {
  const notes = [];
  const sides = new Set();
  for (const { job, steps } of jobs) {
    if (job === 'unknown') SIDES.forEach((s) => sides.add(s));
    else if (job === 'frontend' && steps.includes(INSTALL)) notes.push(NPM_HELP);
    else if (SIDES.includes(job)) sides.add(job);
    else notes.push(`The job "${job}" failed. This agent repairs only the ${SIDES.join(' and ')} jobs.`);
  }
  if (!jobs.length) notes.push('The run did not succeed, but no job is marked as failed (it may have been cancelled).');
  return { sides: SIDES.filter((s) => sides.has(s)), notes };
}

export async function runCiFix({ ai, project, source, reportOnly = false, ask, check, preflight = missingTools, log, requireClean = requireCleanGit, signals = process, exit = process.exit }) {
  const usage = { input: 0, output: 0 };
  let workspace;
  const finish = (status, detail, extra = {}) => {
    const result = { status, detail, changed: [], usage, ...extra };
    log('end', { status, detail, changed: result.changed, usage });
    return result;
  };
  /** Puts the project back and ends the run, keeping what was written. */
  const abandon = (status, detail) => {
    const rejectedAttempt = workspace?.attempt();
    workspace?.restore();
    return finish(status, workspace ? `${detail}\nThe project was restored.` : detail, { rejectedAttempt });
  };
  const handlers = Object.entries(STOP_SIGNALS).map(([signal, code]) => [
    signal,
    () => {
      workspace?.restore(); // first, because the terminal may already be gone
      log('note', { text: 'Interrupted: the project was restored.' });
      exit(code);
    },
  ]);
  const checked = async (sides) => {
    log('step', { text: `running the ${sides.join(' and ')} checks here` });
    const result = await check(sides);
    log('check', { passed: result.passed, summary: redact(result.summary) });
    return result;
  };
  const yes = async (question) => parseAnswer(await ask(question)).decision === 'yes';

  try {
    const { run } = source;
    if (run?.status === 'passed') return finish('passed', `Run ${run.id} passed. There is nothing to repair.`);
    if (run?.status === 'running') return finish('running', `Run ${run.id} has not finished yet. Try again when it has.`);
    if (!reportOnly) requireClean(project);
    if (run && head(project) !== run.sha) {
      return finish('failed', `The run failed at commit ${run.sha.slice(0, 7)}, but ${head(project).slice(0, 7)} is checked out. Check out the commit that failed (or push and wait for its run).`);
    }
    const { sides, notes } = choose(failedJobs(source));
    for (const note of notes) log('note', { text: note });
    if (!sides.length) return finish('explained', notes.join('\n'));

    // A repair is verified on both sides, so both need their tools before anything is spent.
    const missing = preflight(project, reportOnly ? sides : SIDES);
    if (missing.length) return finish('explained', `The checks cannot run on this computer, so nothing was tried:\n${missing.join('\n')}`);

    const local = await checked(sides);
    if (local.passed) {
      return finish('not-reproduced', 'The same checks pass here, so the cause is probably in the CI environment: tool versions, installed packages, the network or the workflow itself. Nothing was changed.');
    }
    if (reportOnly) return finish('report', `Reproduced here. Report only: nothing was changed.\n${clip(redact(local.summary), 1500)}`);

    const logText = run ? run.log : source.logText;
    const diagnosis = await diagnose({ ai, project, logText, local, log, usage });
    log('diagnosis', { text: `\nCAUSE: ${diagnosis.cause}\n\nFiles to change:\n${diagnosis.files.map((f) => `  ${f}`).join('\n')}` });
    if (!(await yes('Fix this? (y/n) '))) return abandon('rejected', 'Not approved.');

    for (const [signal, handler] of handlers) signals.once(signal, handler);
    workspace = workspaceFor(project, diagnosis.files, local.brokenTests);
    const fixed = await fixBuild({
      ai, project, diagnosis, local, workspace, log, usage,
      check: () => checked(sides),
      approvePom: (diff) => yes(`\n${diff}\nMaven will download and run what these dependencies bring. Allow this change to pom.xml? (y/n) `),
      approveFile: (entry) => yes(`The agent also wants to change ${entry.path}\n  Reason: ${entry.purpose}\nAllow? (y/n) `),
    });
    if (!fixed.passed) return abandon('failed', fixed.reason);
    const all = await checked(SIDES);
    if (!all.passed) return abandon('failed', `The failure is repaired, but another check fails:\n${clip(redact(all.summary), 1200)}`);
    const changed = workspace.changed();
    const question = `All checks pass. Review the changes:\n\n${describeChanges(project, changed)}\n${KEEP_PROMPT}`;
    if (!(await approveChanges(ask, question))) return abandon('rejected', 'The checks passed, but you did not keep the changes.');
    return finish('fixed', 'Fix approved. It is not committed: commit and push it yourself.', { changed, undo: workspace.restore });
  } catch (problem) {
    return abandon('failed', problem.message);
  } finally {
    for (const [signal, handler] of handlers) signals.removeListener(signal, handler);
  }
}
