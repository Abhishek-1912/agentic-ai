// Step 4: the checks. A fixed list: the model supplies no part of these commands.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanOutput, clip, runCommand, summarizeMaven, summarizeVitest } from './exec.js';

export function checkCommands(project) {
  const backend = path.join(project, 'backend');
  const frontend = path.join(project, 'frontend');
  const node = (script, ...args) => ({ file: process.execPath, args: [`node_modules/${script}`, ...args], cwd: frontend });
  return [
    { stage: 'backend tests', command: { file: 'mvn', args: ['-B', '-ntp', 'test'], cwd: backend }, details: (o) => summarizeMaven(o).details },
    { stage: 'frontend tests', command: node('vitest/vitest.mjs', 'run'), details: (o) => summarizeVitest(o).details },
    { stage: 'type check', command: node('typescript/bin/tsc', '--noEmit', '--pretty', 'false'), details: (o) => o.trim() },
    { stage: 'frontend build', command: node('vite/bin/vite.js', 'build'), details: (o) => o.trim() },
  ];
}

/** A build can be configured to write into the project, so a check builds into a throwaway folder. */
export function buildInto(check, outDir) {
  if (check.stage !== 'frontend build') return check;
  return { ...check, command: { ...check.command, args: [...check.command.args, '--outDir', outDir, '--emptyOutDir'] } };
}

export async function verify({ project, execute = runCommand }) {
  const out = mkdtempSync(path.join(tmpdir(), 'agent-build-'));
  try {
    for (const check of checkCommands(project)) {
      const { stage, command, details } = buildInto(check, out);
      const run = await execute(command);
      if (run.exitCode !== 0 || run.timedOut) {
        const why = run.timedOut ? 'Timed out.' : clip(details(cleanOutput(run.output, project)), 2600);
        return { passed: false, stage, summary: `FAILED: ${stage}\n${why}` };
      }
    }
    return { passed: true, summary: 'PASSED: backend tests, frontend tests, type check and build.' };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
