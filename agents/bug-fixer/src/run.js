// The whole pipeline: clean project → diagnose → failing test → approve → fix → approve the result.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseAnswer } from '../../shared/approval.js';
import { clip } from '../../shared/exec.js';
import { approveChanges, KEEP_PROMPT } from '../../shared/review.js';
import { buildCommand } from '../../shared/single-test.js';
import { requireCleanGit } from '../../shared/workspace.js';
import { trimError } from '../../shared/context.js';
import { diagnose } from './diagnose.js';
import { fixBug } from './fix.js';
import { reproduce, summarizeRun } from './reproduce.js';
import { testTarget } from './rules.js';
import { readTrace } from './trace.js';
import { workspaceFor } from './workspace.js';

export { trimError };

const MAX_REVISIONS = 5;
const MAX_DIFF = 8000;
// Ctrl+C, `kill`, and closing the terminal, with their usual exit codes.
const STOP_SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

function describe(project, d, failure) {
  const evidence = d.evidence.map((e) => `  ${e.file}:${e.line}`).join('\n');
  return [
    `\nCAUSE: ${d.cause}`,
    evidence,
    `\nFiles to change:\n${d.files.map((f) => `  ${f}`).join('\n')}`,
    `\nNew test ${d.test}:\n${clip(readFileSync(path.join(project, d.test), 'utf8'), 3000)}`,
    `\nIt fails now:\n${clip(failure, 900)}`,
  ].filter(Boolean).join('\n');
}

/** The last gate: the user sees what changed. Passing checks do not mean the fix is right. */
function reviewQuestion(project, testPath, changed) {
  const sources = changed.filter((file) => file !== testPath);
  const diff = sources.length ? execFileSync('git', ['diff', '--no-color', '--relative', '--', ...sources], { cwd: project, encoding: 'utf8' }) : '';
  const shown = diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n…(diff cut off here; run "git diff" in another terminal to see all of it)` : diff;
  return `All checks pass. Review the fix:\n\n${shown || '(no source file changed)'}\nNew test (shown above): ${testPath}\n${KEEP_PROMPT}`;
}

export async function runBugFix({ ai, project, error, ask, check, execute, log, requireClean = requireCleanGit, signals = process, exit = process.exit }) {
  const usage = { input: 0, output: 0 };
  let workspace;
  const finish = (status, detail, extra = {}) => {
    const result = { status, detail, changed: [], usage, ...extra };
    log('end', { status, detail, changed: result.changed, usage });
    return result;
  };
  /** Puts the project back and ends the run, keeping what the model wrote. */
  const abandon = (status, detail, extra = {}) => {
    const rejectedAttempt = workspace?.attempt();
    workspace?.restore();
    return finish(status, workspace ? `${detail}\nThe project was restored.` : detail, { rejectedAttempt, ...extra });
  };
  const handlers = Object.entries(STOP_SIGNALS).map(([signal, code]) => [
    signal,
    () => {
      workspace?.restore(); // first, because the terminal may already be gone
      log('note', { text: 'Interrupted: the project was restored.' });
      exit(code);
    },
  ]);

  try {
    requireClean(project);
    for (const [signal, handler] of handlers) signals.once(signal, handler);
    const runChecks = async () => {
      log('step', { text: 'running all checks' });
      const result = await check();
      log('check', result);
      return result;
    };
    if (!(await runChecks()).passed) log('note', { text: 'Checks already fail before any change; the bug may be the reason. Success still needs all of them green.' });

    const text = trimError(error);
    const trace = readTrace(project, error); // the whole error: frames can sit deep in it
    let diagnosis;
    let failure;
    let feedback;
    let previousTest;
    for (let revision = 0; ; revision++) {
      diagnosis = await diagnose({ ai, project, error: text, trace, previous: diagnosis, feedback, log, usage });
      workspace = workspaceFor(project, diagnosis.test);
      const proof = await reproduce({ ai, project, error: text, trace, diagnosis, workspace, execute, log, usage, previousTest, feedback });
      if (!proof.reproduced) return abandon('not-reproduced', `Could not reproduce the bug in a test.\nCause found: ${diagnosis.cause}\nLast attempt: ${proof.failure}`, { diagnosis });
      failure = proof.failure;
      log('diagnosis', { text: describe(project, diagnosis, failure), diagnosis });

      const answer = parseAnswer(await ask('Fix this bug? (y = yes, n = no, or say what is wrong) '));
      if (answer.decision === 'yes') break;
      if (answer.decision === 'no' || revision >= MAX_REVISIONS) return abandon('rejected', 'Not approved.', { diagnosis });
      feedback = answer.feedback;
      previousTest = readFileSync(path.join(project, diagnosis.test), 'utf8');
      log('note', { text: 'Taking your answer as a comment: diagnosing and writing the test again. (To approve, answer y.)' });
      workspace.restore();
    }

    workspace.freeze(diagnosis.test);
    for (const file of diagnosis.files) {
      const problems = workspace.addFile({ path: file, action: 'edit' });
      if (problems.length) return abandon('failed', problems.join('\n'), { diagnosis });
    }
    const target = testTarget(diagnosis.test);
    const runTest = async () => {
      log('step', { text: 'running the new test' });
      const outcome = summarizeRun(target, await execute(buildCommand(project, target)), project);
      const result = { passed: outcome.passed, summary: outcome.passed ? 'PASSED: the new test.' : `FAILED: the new test\n${clip(outcome.details, 2200)}` };
      log('check', result);
      return result;
    };
    const approveFile = async (entry) =>
      parseAnswer(await ask(`The agent also wants to change ${entry.path}\n  Reason: ${entry.purpose}\nAllow? (y/n) `)).decision === 'yes';
    const fixed = await fixBug({ ai, project, error: text, trace, diagnosis, failure, workspace, runTest, runChecks, approveFile, log, usage });
    if (!fixed.passed) return abandon('failed', fixed.reason, { diagnosis });
    const changed = workspace.changed();
    const question = reviewQuestion(project, diagnosis.test, changed);
    if (!(await approveChanges(ask, question))) return abandon('rejected', 'The checks passed, but you did not keep the fix.', { diagnosis });
    return finish('fixed', 'Fix approved. It is not committed yet.', { changed, diagnosis, undo: workspace.restore });
  } catch (problem) {
    return abandon('failed', problem.message);
  } finally {
    for (const [signal, handler] of handlers) signals.removeListener(signal, handler);
  }
}
