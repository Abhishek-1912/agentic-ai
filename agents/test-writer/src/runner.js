// The only commands the agent can ever cause to run.
import path from 'node:path';
import { cleanOutput, clip, runCommand, scrubEnv, summarizeMaven, summarizeVitest } from '../../shared/exec.js';

export { runCommand, scrubEnv };

/** Allowlist: the command is built here from the target. The model supplies no part of it. */
export function buildCommand(project, target) {
  const cwd = path.join(project, target.moduleDir);
  if (target.kind === 'java') {
    if (!/^[A-Za-z_][\w.]*$/.test(target.testClass)) throw new Error(`Unsafe test class name: ${target.testClass}`);
    return { file: 'mvn', args: ['-B', '-ntp', 'test', `-Dtest=${target.testClass}`], cwd };
  }
  const testFile = target.testPath.slice(`${target.moduleDir}/`.length);
  return { file: process.execPath, args: ['node_modules/vitest/vitest.mjs', 'run', testFile], cwd };
}

/** Vitest does not check types, so a green React test is also type-checked (otherwise `npm run build` could break). */
export function typecheckCommand(project, target) {
  return { file: process.execPath, args: ['node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false'], cwd: path.join(project, target.moduleDir) };
}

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
