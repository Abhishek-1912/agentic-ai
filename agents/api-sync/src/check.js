// The checks after a sync: the frontend commands, then the URLs. The backend is never run.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanOutput, clip, runCommand } from '../../shared/exec.js';
import { checkCommands } from '../../shared/verify.js';
import { clientCalls, unmatched } from './urls.js';

export const CLIENT = 'frontend/src/api/client.ts';
const ORDER = ['type check', 'frontend tests', 'frontend build'];

function urlProblems(project, endpoints) {
  const file = path.join(project, CLIENT);
  if (!endpoints || !existsSync(file)) return [];
  return unmatched(clientCalls(readFileSync(file, 'utf8')).calls, endpoints);
}

/** `endpoints: null` runs the commands only, for the check before anything is changed. */
export async function checkFrontend({ project, endpoints, execute = runCommand }) {
  const commands = checkCommands(project).filter((c) => ORDER.includes(c.stage)).sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage));
  const failures = [];
  const files = new Set();
  for (const { stage, command, details } of commands) {
    const run = await execute(command);
    if (run.exitCode === 0 && !run.timedOut) continue;
    const output = cleanOutput(run.output, project);
    for (const [, file] of output.matchAll(/^(?:frontend\/)?(src\/[^\s(]+)\(\d+,\d+\): error/gm)) files.add(`frontend/${file}`);
    failures.push(`FAILED: ${stage}\n${run.timedOut ? 'Timed out.' : clip(details(output), 2200)}`);
    break;
  }
  const stale = urlProblems(project, endpoints);
  if (stale.length) {
    files.add(CLIENT);
    failures.push(`FAILED: URL check\n${stale.join('\n')}`);
  }
  if (failures.length) return { passed: false, summary: failures.join('\n\n'), files: [...files] };
  return { passed: true, summary: `PASSED: type check, frontend tests, build${endpoints ? ' and URL check' : ''}.`, files: [] };
}
