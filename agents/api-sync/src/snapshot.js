// The API as it is on disk, or as it was at a git ref.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { posix, walk } from '../../shared/paths.js';
import { readJava } from './java.js';

const SOURCES = 'backend/src/main/java';

function git(project, args) {
  return execFileSync('git', args, { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 20 * 1024 * 1024 });
}

function atRef(project, ref) {
  const bad = () => new Error(`Cannot compare with "${ref}": the base must be a commit or branch of this repository.`);
  if (ref.startsWith('-')) throw bad();
  try {
    git(project, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    throw bad();
  }
  return git(project, ['ls-tree', '-r', '-z', '--name-only', ref, '--', SOURCES])
    .split('\0')
    .filter((file) => file.endsWith('.java'))
    .map((file) => ({ path: file, code: git(project, ['show', `${ref}:./${file}`]) }));
}

const onDisk = (project) =>
  walk(path.join(project, SOURCES))
    .filter((full) => full.endsWith('.java'))
    .map((full) => ({ path: posix(path.relative(project, full)), code: readFileSync(full, 'utf8') }));

export function readApi(project, ref = null) {
  const files = ref === null ? onDisk(project) : atRef(project, ref);
  return readJava(files.sort((a, b) => a.path.localeCompare(b.path)));
}
