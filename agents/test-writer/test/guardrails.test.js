import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertWritable, checkTestContent, resolveInside } from '../src/guardrails.js';
import { resolveTarget } from '../src/targets.js';
import { fakeProject, goodJavaTest } from './helpers.js';

const root = fakeProject();
const target = resolveTarget(root, 'MathService');

test('reads stay inside the project', () => {
  assert.throws(() => resolveInside(root, '../outside.txt'), /outside the project/);
  assert.throws(() => resolveInside(root, '/etc/passwd'), /relative/);
  assert.throws(() => resolveInside(root, 'backend/../../x'), /outside the project/);
});

test('secrets and build output are off limits', () => {
  for (const p of ['.env', 'backend/.env.local', 'frontend/node_modules/x.js', 'backend/target/a.class', '.git/config']) {
    assert.throws(() => resolveInside(root, p), /off limits/, p);
  }
});

test('a symlink cannot be used to escape', () => {
  const outside = mkdtempSync(path.join(tmpdir(), 'outside-'));
  symlinkSync(outside, path.join(root, 'backend/link'));
  assert.throws(() => resolveInside(root, 'backend/link/secret.txt'), /outside the project/);
});

test('only the target test file can be written', () => {
  assert.equal(assertWritable(root, target.testPath, target).relative, target.testPath);
  assert.throws(() => assertWritable(root, target.sourcePath, target), /read-only/);
  assert.throws(() => assertWritable(root, 'backend/src/test/java/com/acme/OtherTest.java', target), /only write/);
  assert.throws(() => assertWritable(root, 'backend/src/test/java/../../main/java/com/acme/MathService.java', target), /read-only/);
});

test('good test content is accepted', () => {
  assert.deepEqual(checkTestContent('java', goodJavaTest), []);
  assert.deepEqual(checkTestContent('react', "it('x', () => { expect(1).toBe(1); });"), []);
});

test('cheating is rejected: skipped, empty or assertion-free tests', () => {
  assert.match(checkTestContent('java', `@Disabled ${goodJavaTest}`).join(), /not allowed/);
  assert.match(checkTestContent('react', "it.skip('x', () => { expect(1).toBe(1); });").join(), /not allowed/);
  assert.match(checkTestContent('java', 'class A {}').join(), /no test cases/);
  assert.match(checkTestContent('react', "it('x', () => {});").join(), /assert nothing/);
});

test('dangerous APIs in generated tests are rejected', () => {
  assert.match(checkTestContent('java', `${goodJavaTest} System.getenv("X");`).join(), /environment/);
  assert.match(checkTestContent('react', "import fs from 'node:fs'; it('x', () => expect(1).toBe(1));").join(), /environment/);
  assert.match(checkTestContent('react', "it('x', () => expect(process.env.KEY).toBe(1));").join(), /environment/);
});
