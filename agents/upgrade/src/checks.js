// What has to be true of the upgraded project: the tests pass and the app answers as before.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { missingTools as ciMissing, runChecks, SIDES } from '../../ci-fixer/src/checks.js';
import { runCommand } from '../../shared/exec.js';
import { AppError } from './app.js';
import { compare, timeFormats } from './probes.js';

export function missingTools(project, env = process.env) {
  const missing = ciMissing(project, SIDES, env);
  const java = (env.PATH ?? '').split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, 'java')));
  return java ? missing : [...missing, 'Java was not found. Install Java 17.'];
}

export const testBackend = ({ project, execute = runCommand }) => runChecks({ project, sides: ['backend'], execute });

// The reason an app does not start is at the end of its log. Short enough that later clipping keeps it.
const LOG_TAIL = 1300;

const failed = (summary) => ({ passed: false, summary, errorFiles: [], brokenTests: [] });

export async function assessUpgrade({ probes, before, test, record }) {
  const tests = await test();
  if (!tests.passed) return tests;
  let after;
  try {
    after = await record();
  } catch (problem) {
    if (!(problem instanceof AppError)) throw problem;
    return failed(`The tests pass, but the new app did not start: ${problem.message}\n${problem.output.slice(-LOG_TAIL)}`);
  }
  const differences = compare(before, after);
  if (differences.length) return failed(`The tests pass, but the app answers differently:\n${differences.join('\n')}`);
  const formats = timeFormats(before, after);
  const note = formats.length ? `\nNot counted as a difference, but dates are written differently:\n${formats.map((line) => `  ${line}`).join('\n')}` : '';
  return { passed: true, summary: `The backend tests pass and all ${probes.length} requests were answered as before.${note}`, errorFiles: [], brokenTests: [] };
}
