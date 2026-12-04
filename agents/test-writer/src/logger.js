// How agent #1's steps look in the terminal and the log file.
import { createLogger as createSharedLogger, indent } from '../../shared/log.js';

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

export const createLogger = (dir, name, print) => createSharedLogger(dir, name, format, print);
