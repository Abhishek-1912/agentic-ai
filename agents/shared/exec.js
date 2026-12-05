// Running commands (no shell, scrubbed environment) and shortening their output for a model.
import { execFile } from 'node:child_process';

const TIMEOUT_MS = 5 * 60 * 1000;

/** Generated code must not be able to read API keys from the environment. */
export function scrubEnv(env) {
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)));
  return { ...clean, NO_COLOR: '1', FORCE_COLOR: '0', CI: '1', DEBUG_PRINT_LIMIT: '600' };
}

export function runCommand({ file, args, cwd }, env = process.env) {
  return new Promise((resolve) => {
    // execFile (no shell): nothing can be injected through the arguments.
    execFile(file, args, { cwd, env: scrubEnv(env), timeout: TIMEOUT_MS, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      const timedOut = !!error?.killed;
      resolve({ exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0, output: `${stdout}\n${stderr}`, timedOut });
    });
  });
}

export const clip = (text, max = 2200) => (text.length <= max ? text : `${text.slice(0, max)}\n…(truncated)`);

export function cleanOutput(output, project = '') {
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  return project ? plain.replaceAll(`${project}/`, '') : plain; // an empty project must not strip every slash
}

export function summarizeMaven(output) {
  const totals = [...output.matchAll(/Tests run: (\d+), Failures: \d+, Errors: \d+, Skipped: (\d+)\s*$/gm)].at(-1);
  const lines = output.split('\n');
  const start = lines.findIndex((l) => /^\[INFO\] Results:/.test(l));
  let details;
  if (start >= 0) {
    // Surefire's "Results:" block lists every failure with its message.
    const end = lines.findIndex((l, i) => i > start && /Tests run: \d+, Failures/.test(l));
    details = lines.slice(start, end + 1).filter((l) => l.trim() && !/^\[INFO\]\s*$/.test(l));
  } else {
    // No results block means it never got to the tests, usually a compile error.
    details = [...new Set(lines.filter((l) => l.startsWith('[ERROR]') && !/Help 1|re-run Maven|-X switch|-e switch|For more information|^\[ERROR\]\s*$/.test(l)))];
  }
  return { testsRun: Number(totals?.[1] ?? 0), skipped: Number(totals?.[2] ?? 0), details: details.join('\n') || output.slice(-2200) };
}

export function summarizeVitest(output) {
  const line = output.match(/^\s*Tests\s+(.*)$/m)?.[1] ?? '';
  const count = (word) => Number(line.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0);
  const from = output.search(/Failed (Tests|Suites)|⎯ Unhandled/);
  // Keep each failure's message but cut the long DOM dumps Testing Library prints.
  const details = (from >= 0 ? output.slice(from) : output.slice(-2200))
    .replace(/(Ignored nodes:[^\n]*\n)(<body[\s\S]*?<\/body>)/g, (_, head, dom) => `${head}${dom.slice(0, 500)}\n…`)
    .replace(/\n{3,}/g, '\n\n');
  return { testsRun: count('passed') + count('failed'), skipped: count('skipped') + count('todo'), details };
}
