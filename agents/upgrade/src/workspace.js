// What the model may change during an upgrade, on top of the shared write-with-undo.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { existsExactly, isTestFile, resolveInside } from '../../shared/paths.js';
import { checkPom, POM } from '../../shared/pom.js';
import { createWorkspace } from '../../shared/workspace.js';

export const PROPS = 'backend/src/main/resources/application.properties';
export const MAX_FILES = 6;
const JAVA = /^backend\/src\/(?:main|test)\/java\/.+\.java$/;
// Web and JSON behaviour only: other settings can make the application run things.
const SETTINGS = ['spring.jackson.', 'spring.mvc.', 'spring.web.', 'spring.http.'];
const SERVES_FILES = 'spring.web.resources.'; // can publish the configuration itself over HTTP

function plain(project, file) {
  try {
    return typeof file === 'string' && resolveInside(project, file).relative === file;
  } catch {
    return false;
  }
}

export function validateTarget(project, file, brokenTests) {
  if (!plain(project, file)) return [`${file}: not a plain relative path inside the project.`];
  if (file !== POM && file !== PROPS) {
    if (!JAVA.test(file)) return [`${file}: only Java sources under backend/src, ${PROPS} and ${POM} can be changed.`];
    if (isTestFile(file) && !brokenTests.includes(file)) return [`${file}: a test can be changed only when it does not compile. Fix the code it tests.`];
  }
  if (!existsExactly(project, file)) return [`${file}: name an existing file, spelled exactly.`];
  return [];
}

const lines = (text) => text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l && !/^[#!]/.test(l));
const entries = (text) =>
  new Map(lines(text).map((line) => {
    const match = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line);
    return match ? [match[1], match[2]] : [line, null];
  }));

function checkProperties(before, after) {
  if (before === after) return [];
  if ([before, after].some((text) => lines(text).some((l) => l.endsWith('\\')))) return [`${PROPS}: lines continued with "\\" cannot be checked.`];
  const was = entries(before);
  const now = entries(after);
  const changed = [...new Set([...was.keys(), ...now.keys()])].filter((key) => was.get(key) !== now.get(key));
  return changed
    .filter((key) => !SETTINGS.some((prefix) => key.startsWith(prefix)) || key.startsWith(SERVES_FILES) || /\\|\$\{|file:/i.test(`${key}${now.get(key) ?? ''}`) || now.get(key) === null)
    .map((key) => `${PROPS}: "${key}" may not be changed. Only plain ${SETTINGS.join(', ')} settings can.`);
}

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
    // Checked on every write: a test that compiles again is locked again.
    if (isTestFile(file) && !brokenTests.includes(file)) return [`${file}: a test can be changed only when it does not compile. Fix the code it tests.`];
    const next = content.endsWith('\n') ? content : `${content}\n`;
    if (file === POM) return checkPom(originals.get(file), next);
    if (file === PROPS) return checkProperties(originals.get(file), next);
    return [];
  }

  return Object.assign(workspace, {
    preview,
    write(file, content) {
      const problems = preview(file, content);
      return problems.length ? problems : write(file, content);
    },
  });
}
