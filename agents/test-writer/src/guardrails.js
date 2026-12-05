// Safety rules enforced in CODE. The prompt asks the model to behave; these make sure of it.
import { countAssertions, countTests, forbiddenPattern, skipsTests } from '../../shared/content.js';
import { GuardrailError, resolveInside } from '../../shared/paths.js';

export { GuardrailError, resolveInside };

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

export function checkTestContent(kind, content) {
  const problems = [];
  const hit = forbiddenPattern(kind, content);
  if (hit) problems.push(`Tests may not use processes, files, environment variables or the network (matched ${hit.source}).`);
  if (skipsTests(kind, content)) problems.push('Skipping, disabling or focusing tests is not allowed.');
  if (countTests(kind, content) === 0) problems.push('The file contains no test cases.');
  if (countAssertions(kind, content) === 0) problems.push('The tests assert nothing.');
  return problems;
}
