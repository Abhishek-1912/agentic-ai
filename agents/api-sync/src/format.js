// How the sync agent's steps look in the terminal and the log file.
import { indent } from '../../shared/log.js';

export function format(type, data) {
  switch (type) {
    case 'start':
      return `\n▶ API contract sync\n  base:    ${data.base}\n  model:   ${data.provider}`;
    case 'report':
      return data.text;
    case 'step':
      return `\n── ${data.text} ──`;
    case 'model':
      return [
        `  🧠 model → ${data.tools.length ? data.tools.join(', ') : '(no tool call)'}   [tokens in ${data.usage.input}, out ${data.usage.output}]`,
        data.text && indent(data.text, 4),
      ].filter(Boolean).join('\n');
    case 'tool': {
      const arg = data.args?.path ?? data.args?.dir ?? '';
      const icon = data.isError ? '⛔' : data.name === 'run_checks' ? (data.passed ? '✅' : '❌') : '🔧';
      const head = `  ${icon} ${data.name}${arg ? ` ${arg}` : ''}`;
      return data.isError || data.name === 'give_up' ? `${head}\n${indent(data.result, 14)}` : head;
    }
    case 'check':
      return `  ${data.passed ? '✅' : '❌'} ${indent(data.summary, 14).trimStart()}`;
    case 'note':
      return `  ℹ️  ${data.text}`;
    case 'end': {
      const changed = data.changed.length ? `\n  changed:\n${data.changed.map((f) => `    ${f}`).join('\n')}` : '';
      return `\n■ ${data.status.toUpperCase()}: ${data.detail}${changed}\n  tokens: in ${data.usage.input}, out ${data.usage.output}`;
    }
    default:
      return `  ${type}: ${JSON.stringify(data)}`;
  }
}
