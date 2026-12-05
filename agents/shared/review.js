// The last gate in every agent: the user sees what changed and decides. Passing checks do not mean the code is right.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseAnswer } from './approval.js';

const MAX_CHARS = 8000;
const MAX_ASKS = 6;

function git(project, args) {
  try {
    return execFileSync('git', args, { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

function change(project, file) {
  const tracked = git(project, ['ls-files', '--error-unmatch', '--', file]) !== null;
  if (tracked) return { file, label: 'edited', body: git(project, ['diff', '--no-color', '--relative', '--', file]) ?? '' };
  const lines = readFileSync(path.join(project, file), 'utf8').trimEnd().split('\n');
  return { file, label: 'new', body: `+++ ${file} (new file)\n${lines.map((l) => `+${l}`).join('\n')}\n` };
}

export function describeChanges(project, files) {
  const changes = files.map((file) => change(project, file));
  const list = changes.map((c) => `  ${c.label.padEnd(7)} ${c.file}`).join('\n');
  const body = changes.map((c) => c.body).join('\n');
  const shown = body.length > MAX_CHARS ? `${body.slice(0, MAX_CHARS)}\n…(cut off here; open the listed files, or run "git diff" in another terminal, to see all of it)` : body;
  return `${list}\n\n${shown}`;
}

/** Only a clear yes keeps the changes. Silence means no; anything else is asked again. */
export async function approveChanges(ask, question) {
  for (let asks = 0; asks < MAX_ASKS; asks++) {
    const { decision } = parseAnswer(await ask(question));
    if (decision !== 'revise') return decision === 'yes';
  }
  return false;
}

export const KEEP_PROMPT = 'The changes are in your files now, so you can also open or run them.\nKeep these changes? (y = keep, n = undo) ';
