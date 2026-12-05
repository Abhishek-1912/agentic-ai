// The whole pipeline: record the old app → approve → apply the rules → test and compare → repair → approve the result.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseAnswer } from '../../shared/approval.js';
import { clip } from '../../shared/exec.js';
import { POM } from '../../shared/pom.js';
import { approveChanges, describeChanges, KEEP_PROMPT } from '../../shared/review.js';
import { requireCleanGit } from '../../shared/workspace.js';
import { AppError } from './app.js';
import { assessUpgrade } from './checks.js';
import { repair } from './repair.js';
import { bootVersion, planUpgrade, TARGET } from './rules.js';
import { PROPS, workspaceFor } from './workspace.js';

// Ctrl+C, `kill`, and closing the terminal, with their usual exit codes.
const STOP_SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

export async function runUpgrade({ ai, project, probes, reportOnly = false, ask, steps, log, requireClean = requireCleanGit, signals = process, exit = process.exit }) {
  const usage = { input: 0, output: 0 };
  const originals = new Map(); // files the rules wrote -> content before, or null
  let workspace;
  const full = (file) => path.join(project, file);
  const restore = () => {
    workspace?.restore(); // the model's changes first: they sit on top of the rules
    for (const [file, original] of originals) {
      if (original === null) rmSync(full(file), { force: true });
      else writeFileSync(full(file), original);
    }
  };
  const finish = (status, detail, extra = {}) => {
    const result = { status, detail, changed: [], usage, ...extra };
    log('end', { status, detail, changed: result.changed, usage });
    return result;
  };
  const abandon = (status, detail) => {
    const rejectedAttempt = workspace?.attempt();
    restore();
    return finish(status, originals.size ? `${detail}\nThe project was restored.` : detail, { rejectedAttempt });
  };
  const handlers = Object.entries(STOP_SIGNALS).map(([signal, code]) => [
    signal,
    () => {
      restore(); // first, because the terminal may already be gone
      log('note', { text: 'Interrupted: the project was restored.' });
      exit(code);
    },
  ]);
  const yes = async (question) => parseAnswer(await ask(question)).decision === 'yes';
  const step = async (text, work) => {
    log('step', { text });
    return work();
  };

  try {
    const version = bootVersion(project);
    if (version?.startsWith('4.')) return finish('nothing-to-do', `The project is already on Spring Boot ${version}.`);
    if (!version?.startsWith('3.5.')) return finish('explained', `This agent upgrades only Spring Boot 3.5 to ${TARGET}. Found: ${version ?? 'no spring-boot-starter-parent in backend/pom.xml'}.`);
    const plan = planUpgrade(project);
    const listed = plan.applied.map((rule) => `  - ${rule.what}`).join('\n');
    if (reportOnly) return finish('report', `Report only: nothing was changed. The upgrade would:\n${listed}`);

    requireClean(path.join(project, 'backend'));
    const missing = steps.preflight();
    if (missing.length) return finish('explained', `The checks cannot run on this computer, so nothing was tried:\n${missing.join('\n')}`);
    for (const [signal, handler] of handlers) signals.once(signal, handler);

    const baseline = await step('testing the project as it is now', steps.test);
    if (!baseline.passed) return finish('explained', `The tests already fail before the upgrade. Repair that first.\n${clip(baseline.summary, 1500)}`);
    let before;
    try {
      before = await step('starting the old app and recording its answers', steps.record);
    } catch (problem) {
      if (!(problem instanceof AppError)) throw problem;
      return finish('explained', `The app does not start before the upgrade: ${problem.message}\n${problem.output.slice(-1500)}`);
    }

    log('plan', { text: `\nSpring Boot ${version} → ${TARGET}\n\n${listed}\n\nNew libraries will be downloaded by Maven.` });
    if (!(await yes('Apply these changes? (y/n) '))) return abandon('rejected', 'Not approved.');
    for (const [file, content] of plan.files) {
      originals.set(file, existsSync(full(file)) ? readFileSync(full(file), 'utf8') : null);
      writeFileSync(full(file), content);
    }

    // A test may stop compiling only after an earlier error is gone, so this list can grow.
    const broken = [];
    const assess = async () => {
      const result = await step('testing the upgraded project and comparing its answers', () => assessUpgrade({ probes, before, test: steps.test, record: steps.record }));
      broken.push(...result.brokenTests.filter((file) => !broken.includes(file)));
      log('check', { passed: result.passed, summary: result.summary });
      return result;
    };
    let state = await assess();
    if (!state.passed) {
      workspace = workspaceFor(project, [POM, PROPS, ...state.errorFiles], broken);
      const repaired = await repair({
        ai, project, failure: state, workspace, assess, log, usage,
        approvePom: (diff) => yes(`\n${diff}\nMaven will download and run what these dependencies bring. Allow this change to pom.xml? (y/n) `),
        approveFile: (entry) => yes(`The agent also wants to change ${entry.path}\n  Reason: ${entry.purpose}\nAllow? (y/n) `),
      });
      if (!repaired.passed) return abandon('failed', `${repaired.reason}\n${clip(repaired.last.summary, 1500)}`);
      state = repaired.last;
    }
    const all = await step('running every backend and frontend check', steps.verifyAll);
    if (!all.passed) return abandon('failed', `The upgrade passes its own checks, but another check fails:\n${clip(all.summary, 1200)}`);
    const changed = [...new Set([...originals.keys(), ...(workspace?.changed() ?? [])])];
    const question = `All checks pass. ${state.summary}\nReview the changes:\n\n${describeChanges(project, changed)}\n${KEEP_PROMPT}`;
    if (!(await approveChanges(ask, question))) return abandon('rejected', 'The checks passed, but you did not keep the changes.');
    return finish('upgraded', `Spring Boot ${TARGET}. ${state.summary}\nNothing is committed: commit it yourself.`, { changed, undo: restore });
  } catch (problem) {
    return abandon('failed', problem.message);
  } finally {
    for (const [signal, handler] of handlers) signals.removeListener(signal, handler);
  }
}
