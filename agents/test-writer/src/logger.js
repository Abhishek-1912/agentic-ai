// Prints every step of the loop and saves it, so you can see exactly what the agent did.
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const indent = (text, max) => {
  const lines = String(text).trimEnd().split('\n');
  const shown = lines.slice(0, max).map((l) => `      ${l.length > 160 ? `${l.slice(0, 160)}…` : l}`);
  if (lines.length > max) shown.push(`      … (${lines.length - max} more lines)`);
  return shown.join('\n');
};

export function format(type, data) {
  switch (type) {
    case 'start':
      return `\n▶ Test writer: ${data.target}\n  writes:   ${data.testFile}\n  model:    ${data.provider}\n  limit:    ${data.maxIterations} iterations`;
    case 'iteration':
      return `\n── iteration ${data.iteration}/${data.maxIterations} ──`;
    case 'model':
      return [
        `  🧠 model → ${data.tools.length ? data.tools.join(', ') : '(no tool call)'}   [tokens in ${data.usage.input}, out ${data.usage.output}]`,
        data.text && indent(data.text, 4),
      ].filter(Boolean).join('\n');
    case 'tool': {
      const icon = data.isError ? '⛔' : data.name === 'run_tests' ? (data.passed ? '✅' : '❌') : '🔧';
      const arg = data.args?.path ?? data.args?.dir ?? '';
      const head = `  ${icon} ${data.name}${arg ? ` ${arg}` : ''}`;
      if (data.isError || data.name === 'run_tests' || data.name === 'give_up') return `${head}\n${indent(data.result, 14)}`;
      if (data.name === 'write_file') return `${head}\n${indent(data.result, 2)}`;
      return `${head}  (${String(data.result).split('\n').length} lines)`;
    }
    case 'note':
      return `  ℹ️  ${data.text}`;
    case 'end':
      return `\n■ ${data.status.toUpperCase()}: ${data.detail}\n  iterations: ${data.iterations}   tokens: in ${data.usage.input}, out ${data.usage.output}\n  production code unchanged: ${data.productionUnchanged ? 'yes' : 'NO — check git diff!'}`;
    default:
      return `  ${type}: ${JSON.stringify(data)}`;
  }
}

export function createLogger(dir, name, print = console.log) {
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
