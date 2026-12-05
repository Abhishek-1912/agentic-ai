// A readable difference between two texts, for showing a change before it is written.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function diffText(before, after) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agent-diff-'));
  try {
    writeFileSync(path.join(dir, 'before'), before);
    writeFileSync(path.join(dir, 'after'), after);
    execFileSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', 'before', 'after'], { cwd: dir, encoding: 'utf8' });
    return '(no change)';
  } catch (error) {
    if (!error.stdout) throw error;
    return error.stdout; // git exits with 1 when the files differ
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
