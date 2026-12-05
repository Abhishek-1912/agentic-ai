// The only commands the agent can ever cause to run.
import { cleanOutput, clip, runCommand, scrubEnv, summarizeMaven, summarizeVitest } from '../../shared/exec.js';

export { runCommand, scrubEnv };
export { buildCommand, typecheckCommand } from '../../shared/single-test.js';

export function summarizeTypecheck({ exitCode, output }) {
  if (exitCode === 0) return null;
  return `FAILED: the tests pass, but the TypeScript type check does not.\n${clip(output.trim())}`;
}

export function summarize(target, { exitCode, output, timedOut }, project = '') {
  const clean = cleanOutput(output, project);
  const result = target.kind === 'java' ? summarizeMaven(clean) : summarizeVitest(clean);
  const passed = exitCode === 0 && result.testsRun > 0 && result.skipped === 0 && !timedOut;
  let summary = passed ? `PASSED: ${result.testsRun} test(s).` : `FAILED (exit ${exitCode}).\n${clip(result.details)}`;
  if (timedOut) summary = 'FAILED: the test run timed out. Look for a test that never finishes.';
  return { passed, testsRun: result.testsRun, summary };
}
