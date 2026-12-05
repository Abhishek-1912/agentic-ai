// What this agent may write, on top of the shared write-with-undo.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { existsExactly, isProtected, isTestFile, resolveInside } from '../../shared/paths.js';
import { createWorkspace } from '../../shared/workspace.js';

export const TYPES = 'frontend/src/types.ts';
const MAX_FILES = 8;

/** Ways of silencing the compiler instead of fixing what it found. */
const ESCAPES = [
  [/@ts-(ignore|expect-error|nocheck)/g, 'a @ts- comment'],
  [/\bas\s+(?:unknown\s+as\b|never\b)/g, 'a forced cast ("as unknown as" or "as never")'],
  [/:\s*any\b|\bas\s+any\b|<\s*any\b|\bany\s*\[\]|[,|&]\s*any\s*(?=[>,|&)\]])/g, 'the type "any"'],
];

function validate(project, file) {
  if (typeof file !== 'string' || !/^frontend\/src\/.+\.tsx?$/.test(file) || file.includes('..')) return ['Only existing .ts or .tsx files under frontend/src can be changed.'];
  if (file === TYPES) return [`${TYPES} was already updated from the Java code and cannot be changed.`];
  if (isProtected(file)) return [`${file} is protected.`];
  if (resolveInside(project, file).relative !== file || !existsExactly(project, file)) return [`${file} does not exist. New files cannot be created.`];
  return [];
}

export function workspaceFor(project, files) {
  let byCode = false; // only writeTypes may add types.ts
  const validateExtra = (root, entry) => (byCode && entry?.path === TYPES ? [] : validate(root, entry?.path));
  const workspace = createWorkspace(project, { files: [] }, { isTestFile, maxFiles: MAX_FILES + 1, validateExtra });
  const before = new Map();
  const write = workspace.write;
  const add = (file) => workspace.addFile({ path: file, action: 'edit' });
  for (const file of files) add(file);
  return Object.assign(workspace, {
    write(file, content) {
      if (workspace.entries().some((e) => e.path === file) && typeof content === 'string') {
        if (!before.has(file)) before.set(file, readFileSync(path.join(project, file), 'utf8'));
        const count = (text, pattern) => text.match(pattern)?.length ?? 0;
        const added = ESCAPES.filter(([pattern]) => count(content, pattern) > count(before.get(file), pattern));
        if (added.length) return added.map(([, what]) => `Do not add ${what}. Fix the code so the types are right.`);
      }
      return write(file, content);
    },
    /** types.ts is written by code, once, and then frozen. */
    writeTypes(content) {
      byCode = true;
      const problems = add(TYPES);
      byCode = false;
      if (problems.length) return problems;
      const refused = write(TYPES, content);
      workspace.freeze(TYPES);
      return refused;
    },
  });
}
