// Safety rules enforced in CODE. The prompt asks the model to behave; these make sure of it.
import { realpathSync, existsSync } from 'node:fs';
import path from 'node:path';

export class GuardrailError extends Error {}

const HIDDEN = /(^|\/)(\.env[^/]*|\.git|node_modules|target|dist)(\/|$)/;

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
  const relative = path.relative(realRoot, real).split(path.sep).join('/');
  if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) {
    throw new GuardrailError(`"${requested}" is outside the project.`);
  }
  if (HIDDEN.test(relative)) throw new GuardrailError(`"${requested}" is off limits (secrets or build output).`);
  return { full: real, relative: relative || '.' };
}

/** The agent may write exactly one file: the test file for its target, inside a test folder. */
export function assertWritable(root, requested, target) {
  const resolved = resolveInside(root, requested);
  if (!resolved.relative.startsWith(`${target.testDir}/`)) {
    throw new GuardrailError(`Writing outside ${target.testDir}/ is not allowed. Production code is read-only.`);
  }
  if (resolved.relative !== target.testPath) {
    throw new GuardrailError(`You may only write ${target.testPath}.`);
  }
  return resolved;
}

// Running a generated test means running generated code, so block the obvious escape hatches.
// This is a safety net, not a sandbox (see the README).
const FORBIDDEN = {
  java: [/Runtime\s*\.\s*getRuntime/, /ProcessBuilder/, /System\s*\.\s*(getenv|exit)/, /java\.nio\.file/, /java\.io\.File/, /java\.net\./],
  react: [/child_process/, /process\s*\.\s*(env|exit|binding)/, /from\s+['"](node:|fs['"/])/, /\brequire\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/, /import\s*\(\s*['"](node:|fs)/],
};

const SKIPPED = {
  java: /@Disabled|assumeTrue|assumeFalse|Assumptions\./,
  react: /\b(it|test|describe)\s*\.\s*(skip|only|todo|skipIf|runIf)\b|\bx(it|describe)\s*\(/,
};

export function checkTestContent(kind, content) {
  const problems = [];
  const hit = FORBIDDEN[kind].find((pattern) => pattern.test(content));
  if (hit) problems.push(`Tests may not use processes, files, environment variables or the network (matched ${hit.source}).`);
  if (SKIPPED[kind].test(content)) problems.push('Skipping, disabling or focusing tests is not allowed.');
  const hasTest = kind === 'java' ? /@(Test|ParameterizedTest)\b/.test(content) : /\b(it|test)(\.each)?\s*[([`]/.test(content);
  if (!hasTest) problems.push('The file contains no test cases.');
  const hasAssertion = kind === 'java' ? /\bassert\w*\s*\(|\bverify\w*\s*\(|andExpect\s*\(/.test(content) : /\bexpect\s*\(/.test(content);
  if (!hasAssertion) problems.push('The tests assert nothing.');
  return problems;
}
