// This agent's write rules on top of the shared write-with-undo.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { addedEscapes } from '../../shared/escapes.js';
import { isTestFile } from '../../shared/paths.js';
import { createWorkspace } from '../../shared/workspace.js';
import { checkPom, POM } from './pom.js';
import { validateTarget } from './rules.js';

export const MAX_FILES = 6;

/** Ways application code could make a check pass without fixing anything. */
const MEDDLING = [/\bglobalThis\b/g, /\bdeclare\s+(?:global|module)\b/g, /\bexpect\s*[.(=]/g, /\bvi\s*\./g, /from\s+['"](?:vitest|@testing-library)/g];
const count = (text, pattern) => text.match(pattern)?.length ?? 0;

export function workspaceFor(project, files, brokenTests) {
  const workspace = createWorkspace(project, { files: [] }, { isTestFile, maxFiles: MAX_FILES, validateExtra: (root, entry) => validateTarget(root, entry?.path, brokenTests) });
  const originals = new Map();
  const write = workspace.write;
  for (const file of files) workspace.addFile({ path: file, action: 'edit' });

  /** Why this content would be refused by this agent's own rules. Writes nothing. */
  function preview(file, content) {
    if (!workspace.entries().some((e) => e.path === file)) return [`${file} is not in the list of files you may change.`];
    if (typeof content !== 'string' || !content.trim()) return ['The file content is empty. Send the complete file.'];
    if (!originals.has(file)) originals.set(file, readFileSync(path.join(project, file), 'utf8'));
    if (file === POM) return checkPom(originals.get(file), content.endsWith('\n') ? content : `${content}\n`);
    if (!/\.tsx?$/.test(file)) return [];
    const problems = addedEscapes(originals.get(file), content).map((what) => `Do not add ${what}. Fix the code so the types are right.`);
    if (!isTestFile(file) && MEDDLING.some((pattern) => count(content, pattern) > count(originals.get(file), pattern))) {
      problems.push('Application code may not touch global names, redeclare types of modules or use the test tools. Fix the real cause.');
    }
    return problems;
  }

  return Object.assign(workspace, {
    preview,
    write(file, content) {
      const problems = preview(file, content);
      return problems.length ? problems : write(file, content);
    },
  });
}
