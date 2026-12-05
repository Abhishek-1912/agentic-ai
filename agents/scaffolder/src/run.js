// The whole pipeline: clean project → checks pass → plan → approve → build → check → fix → approve the result.
import { approveChanges, describeChanges, KEEP_PROMPT } from '../../shared/review.js';
import { buildFiles } from './builder.js';
import { formatPlan, parseAnswer } from './approval.js';
import { unlistedCallers } from './callers.js';
import { fixErrors } from './fixer.js';
import { validatePlan } from './plan-rules.js';
import { makePlan } from './planner.js';
import { createWorkspace, requireCleanGit } from './workspace.js';

const MAX_REVISIONS = 5;
// Ctrl+C, `kill`, and closing the terminal, with their usual exit codes.
const STOP_SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

export async function runScaffold({ ai, project, ticket, plan, planOnly = false, ask, check, log, onPlan = () => {}, requireClean = requireCleanGit, signals = process, exit = process.exit }) {
  const usage = { input: 0, output: 0 };
  const finish = (status, detail, extra = {}) => {
    const result = { status, detail, changed: [], usage, ...extra };
    log('end', { status, detail, changed: result.changed, usage });
    return result;
  };

  let workspace;
  try {
    requireClean(project);
    log('step', { text: 'checking that the project passes before anything changes' });
    const baseline = await check();
    if (!baseline.passed) return finish('failed', `The checks already fail before any change.\n${baseline.summary}`);

    if (plan) {
      const problems = validatePlan(project, plan);
      if (problems.length) return finish('failed', `The saved plan is not valid:\n- ${problems.join('\n- ')}`);
    } else {
      plan = await makePlan({ ai, project, ticket, log, usage });
    }
    onPlan(plan);
    log('plan', { text: formatPlan(plan, unlistedCallers(project, plan)), plan });
    if (planOnly) return finish('planned', 'Plan saved. Nothing was written.');

    for (let revision = 0; ; revision++) {
      const answer = parseAnswer(await ask('Build this plan? (y = yes, n = no, or type what to change) '));
      if (answer.decision === 'yes') break;
      if (answer.decision === 'no' || revision >= MAX_REVISIONS) return finish('rejected', 'Plan not approved. Nothing was written.');
      plan = await makePlan({ ai, project, ticket, previous: plan, feedback: answer.feedback, log, usage });
      onPlan(plan);
      log('plan', { text: formatPlan(plan, unlistedCallers(project, plan)), plan });
    }

    workspace = createWorkspace(project, plan);
    const handlers = Object.entries(STOP_SIGNALS).map(([signal, code]) => [
      signal,
      () => {
        workspace.restore(); // first, because the terminal may already be gone
        log('note', { text: 'Interrupted: the project was restored.' });
        exit(code);
      },
    ]);
    for (const [signal, handler] of handlers) signals.once(signal, handler);
    try {
      await buildFiles({ ai, project, ticket, plan, workspace, log, usage });

      const runChecks = async () => {
        log('step', { text: 'running all checks' });
        const result = await check();
        log('check', result);
        return result;
      };
      let result = await runChecks();
      if (!result.passed) {
        const approveFile = async (entry) =>
          parseAnswer(await ask(`The agent also wants to ${entry.action} ${entry.path}\n  Reason: ${entry.purpose}\nAllow? (y/n) `)).decision === 'yes';
        const fixed = await fixErrors({ ai, project, ticket, plan, workspace, failure: result, check: runChecks, approveFile, log, usage });
        result = { passed: fixed.passed, summary: fixed.reason };
      }
      if (result.passed) {
        const changed = workspace.changed();
        if (await approveChanges(ask, `All checks pass. Review the changes:\n\n${describeChanges(project, changed)}\n${KEEP_PROMPT}`)) {
          return finish('passed', 'Changes approved. They are not committed yet.', { changed });
        }
      }

      const attempt = workspace.attempt();
      workspace.restore();
      const [status, why] = result.passed ? ['rejected', 'The checks passed, but you did not keep the changes.'] : ['failed', result.summary];
      return finish(status, `${why}\nThe project was restored.`, { rejectedAttempt: attempt });
    } finally {
      for (const [signal, handler] of handlers) signals.removeListener(signal, handler);
    }
  } catch (error) {
    const attempt = workspace?.attempt();
    workspace?.restore();
    return finish('failed', `${error.message}${workspace ? '\nThe project was restored.' : ''}`, { rejectedAttempt: attempt });
  }
}
