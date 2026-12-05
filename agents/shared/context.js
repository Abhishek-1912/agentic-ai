// Fitting the error and the source files into a small request without losing the part that matters.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const OMITTED = '// …lines omitted…';

/** Character budget for a model that has a token limit (about 4 characters per token). */
export const charBudget = (ai) => ai.maxInputTokens * 4;

/** Long traces are mostly framework frames: keep the start and every root cause. */
export function trimError(text, max = 6000) {
  if (text.length <= max) return text;
  const lines = text.split('\n');
  const causes = lines.flatMap((line, i) => (/^\s*Caused by:/.test(line) ? lines.slice(i, i + 4) : [])).join('\n').slice(0, Math.floor(max * 0.4));
  return `${text.slice(0, Math.max(0, max - causes.length - 20))}\n…(shortened)\n${causes}`;
}

/** The top of the file plus the lines around the ones the error or diagnosis points at. */
function excerpt(body, share, focus) {
  if (body.length <= share) return body;
  const lines = body.split('\n');
  if (focus.length === 0) return `${body.slice(0, share)}\n${OMITTED}`;
  const head = body.slice(0, Math.floor(share * 0.2));
  const room = Math.floor((share - head.length) / focus.length);
  const windows = focus.map((line) => {
    let from = Math.min(line, lines.length) - 1;
    let to = from + 1;
    let size = lines[from]?.length ?? 0;
    while (from > 0 || to < lines.length) {
      const next = (from > 0 ? lines[from - 1].length + 1 : 0) + (to < lines.length ? lines[to].length + 1 : 0);
      if (size + next > room) break;
      size += next;
      from = Math.max(0, from - 1);
      to = Math.min(lines.length, to + 1);
    }
    return lines.slice(from, to).join('\n');
  });
  return [head, ...windows, ''].join(`\n${OMITTED}\n`);
}

/** Shows each file whole if it fits its share of the budget; small files leave room for big ones. */
export function showFiles(project, files, budget, focus = [], hidden = new Set()) {
  const bodies = files.map((file) => ({ file, body: hidden.has(file) ? '(you rewrote this file; see your latest write_file call, or read it)' : readFileSync(path.join(project, file), 'utf8') }));
  let left = budget;
  const shown = new Map();
  [...bodies].sort((a, b) => a.body.length - b.body.length).forEach(({ file, body }, i) => {
    const text = excerpt(body, Math.floor(left / (bodies.length - i)), focus.filter((f) => f.file === file).map((f) => f.line));
    left -= text.length;
    shown.set(file, text);
  });
  return bodies.map(({ file }) => `--- ${file}\n${shown.get(file)}`).join('\n');
}
