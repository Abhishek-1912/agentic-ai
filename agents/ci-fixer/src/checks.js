// The checks CI runs, run here. A fixed list: neither the log nor the model supplies any part of a command.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanOutput, clip, runCommand } from '../../shared/exec.js';
import { isTestFile } from '../../shared/paths.js';
import { buildInto, checkCommands } from '../../shared/verify.js';

export const SIDES = ['backend', 'frontend'];
const STAGES = { backend: ['backend tests'], frontend: ['type check', 'frontend tests', 'frontend build'] };

const FRONTEND_TOOLS = ['typescript/bin/tsc', 'vitest/vitest.mjs', 'vite/bin/vite.js'];

/** What has to be installed here before a failure of these checks could mean anything. */
export function missingTools(project, sides, env = process.env) {
  const missing = [];
  const onPath = (name) => (env.PATH ?? '').split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, name)));
  if (sides.includes('backend') && !onPath('mvn')) missing.push('Maven (mvn) was not found. Install Maven and Java 17.');
  if (sides.includes('frontend') && !FRONTEND_TOOLS.every((tool) => existsSync(path.join(project, 'frontend/node_modules', tool)))) {
    missing.push(`The frontend packages are not installed. Run: npm --prefix ${path.relative(process.cwd(), path.join(project, 'frontend')) || 'frontend'} ci`);
  }
  return missing;
}

/** Project paths named in the output, and those a compiler (not a failed assertion) complained about. */
function named(side, output) {
  const inSide = (file) => (file.startsWith(`${side}/`) ? file : `${side}/${file}`);
  const files = [...output.matchAll(/(?<![\w/.-])((?:backend\/|frontend\/)?src\/[\w./-]+\.(?:java|tsx?))/g)].map((m) => inSide(m[1]));
  const compiler = [...output.matchAll(/^(?:\[ERROR\] )?((?:backend\/|frontend\/)?src\/[\w./-]+\.(?:java|tsx?))(?::\[\d+,\d+\]|\(\d+,\d+\): error TS)/gm)].map((m) => inSide(m[1]));
  return { files, compiler };
}

export async function runChecks({ project, sides, execute = runCommand }) {
  const out = mkdtempSync(path.join(tmpdir(), 'cifix-build-'));
  const failures = [];
  const errorFiles = new Set();
  const brokenTests = new Set();
  try {
    const commands = checkCommands(project);
    for (const side of SIDES.filter((s) => sides.includes(s))) {
      for (const stage of STAGES[side]) {
        const { command, details } = buildInto(commands.find((c) => c.stage === stage), out);
        const run = await execute(command);
        if (run.exitCode === 0 && !run.timedOut) continue;
        const output = cleanOutput(run.output, project);
        const { files, compiler } = named(side, output);
        for (const file of files) errorFiles.add(file);
        for (const file of compiler.filter(isTestFile)) brokenTests.add(file);
        failures.push({ side, stage, summary: `FAILED: ${stage}\n${run.timedOut ? 'Timed out.' : clip(details(output), 2200)}` });
        break;
      }
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const passed = failures.length === 0;
  const summary = passed ? `PASSED: the ${sides.join(' and ')} checks.` : failures.map((f) => f.summary).join('\n\n');
  return { passed, summary, failures, errorFiles: [...errorFiles], brokenTests: [...brokenTests] };
}
