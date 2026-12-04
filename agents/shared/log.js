// Prints every step of an agent run and saves it (.log to read, .jsonl with full detail).
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const indent = (text, max) => {
  const lines = String(text).trimEnd().split('\n');
  const shown = lines.slice(0, max).map((l) => `      ${l.length > 160 ? `${l.slice(0, 160)}…` : l}`);
  if (lines.length > max) shown.push(`      … (${lines.length - max} more lines)`);
  return shown.join('\n');
};

export function createLogger(dir, name, format, print = console.log) {
  mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${name}`);
  const log = (type, data) => {
    const line = format(type, data);
    print(line);
    appendFileSync(`${base}.log`, `${line}\n`);
    appendFileSync(`${base}.jsonl`, `${JSON.stringify({ at: new Date().toISOString(), type, ...data })}\n`);
  };
  log.base = base;
  return log;
}
