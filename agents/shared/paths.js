// Path rules shared by every agent: stay inside the project, never touch secrets or build output.
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export class GuardrailError extends Error {}

const HIDDEN = /(^|\/)(\.env[^/]*|\.git|node_modules|target|dist)(\/|$)/i;

export const posix = (p) => p.split(path.sep).join('/');

export function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

/** Resolve a model-supplied relative path and refuse anything outside the project. */
export function resolveInside(root, requested) {
  if (typeof requested !== 'string' || !requested.trim()) throw new GuardrailError('A relative path is required.');
  if (path.isAbsolute(requested)) throw new GuardrailError('Use a path relative to the project root.');
  const realRoot = realpathSync(root);
  const full = path.resolve(realRoot, requested);
  // Follow symlinks on the closest part that exists, so a link cannot point outside.
  let existing = full;
  while (!existsSync(existing)) existing = path.dirname(existing);
  const real = path.join(realpathSync(existing), path.relative(existing, full));
  const relative = posix(path.relative(realRoot, real));
  if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) {
    throw new GuardrailError(`"${requested}" is outside the project.`);
  }
  if (HIDDEN.test(relative)) throw new GuardrailError(`"${requested}" is off limits (secrets or build output).`);
  return { full: real, relative: relative || '.' };
}

/** True only if the file exists with exactly this spelling (macOS file names ignore case). */
export function existsExactly(project, relative) {
  let folder = project;
  for (const part of relative.split('/')) {
    if (!existsSync(folder) || !statSync(folder).isDirectory() || !readdirSync(folder).includes(part)) return false;
    folder = path.join(folder, part);
  }
  return statSync(folder).isFile();
}

export const isTestFile = (file) => /^backend\/src\/test\/|(^|\/)__tests__\/|\.(test|spec)\.tsx?$/i.test(file);
export const isProtected = (file) => /(^|\/)(test-setup\.tsx?|[^/]*\.d\.ts)$/i.test(file);
