// The checks after a sync: the frontend commands, then the URLs. The backend is never run.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanOutput, clip, runCommand } from '../../shared/exec.js';
import { checkCommands } from '../../shared/verify.js';
import { clientCalls, unjudged, unmatched } from './urls.js';

export const CLIENT = 'frontend/src/api/client.ts';
const ORDER = ['type check', 'frontend tests', 'frontend build'];

/** Stale calls, and a sentence that says how much of client.ts was really checked. */
function urlCheck(project, endpoints, unread) {
  const file = path.join(project, CLIENT);
  const { calls, unchecked } = clientCalls(existsSync(file) ? readFileSync(file, 'utf8') : '');
  const skipped = unchecked.length + unjudged(calls, endpoints, unread).length;
  let covered = 'and URL check.';
  if (!calls.length) covered = 'URLs were NOT checked: no request() or fetch() call in client.ts could be read.';
  else if (skipped) covered = `and URL check (${skipped} call(s) could not be checked).`;
  return { stale: unmatched(calls, endpoints, unread), covered };
}

/** A build can be configured to write into the backend, so it writes to a throwaway folder here. */
function elsewhere({ stage, command, details }, out) {
  if (stage !== 'frontend build') return { stage, command, details };
  return { stage, details, command: { ...command, args: [...command.args, '--outDir', out, '--emptyOutDir'] } };
}

/** `endpoints: null` runs the commands only, for the check before anything is changed. */
export async function checkFrontend({ project, endpoints, unread = [], execute = runCommand }) {
  const out = mkdtempSync(path.join(tmpdir(), 'apisync-build-'));
  const commands = checkCommands(project)
    .filter((c) => ORDER.includes(c.stage))
    .sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage))
    .map((c) => elsewhere(c, out));
  const failures = [];
  const files = new Set();
  try {
    for (const { stage, command, details } of commands) {
      const run = await execute(command);
      if (run.exitCode === 0 && !run.timedOut) continue;
      const output = cleanOutput(run.output, project);
      for (const [, file] of output.matchAll(/^(?:frontend\/)?(src\/[^\s(]+)\(\d+,\d+\): error/gm)) files.add(`frontend/${file}`);
      failures.push(`FAILED: ${stage}\n${run.timedOut ? 'Timed out.' : clip(details(output), 2200)}`);
      break;
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const urls = endpoints && urlCheck(project, endpoints, unread);
  if (urls?.stale.length) {
    files.add(CLIENT);
    failures.push(`FAILED: URL check\n${urls.stale.join('\n')}`);
  }
  if (failures.length) return { passed: false, summary: failures.join('\n\n'), files: [...files] };
  return { passed: true, summary: `PASSED: type check, frontend tests, build${urls ? `, ${urls.covered}` : '.'}`, files: [] };
}
