import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTarget } from '../src/targets.js';
import { buildCommand, scrubEnv, summarize } from '../src/runner.js';
import { fakeProject, mavenFail, mavenPass } from './helpers.js';

const root = fakeProject();

test('resolves a Java class to its test file', () => {
  const t = resolveTarget(root, 'MathService');
  assert.equal(t.testPath, 'backend/src/test/java/com/acme/MathServiceTest.java');
  assert.equal(t.testClass, 'com.acme.MathServiceTest');
});

test('resolves a React component, with the import path from the test file', () => {
  const t = resolveTarget(root, 'frontend/src/components/Badge.tsx');
  assert.equal(t.testPath, 'frontend/src/__tests__/components/Badge.test.tsx');
  assert.equal(t.importPath, '../../components/Badge');
});

test('unknown targets are an error', () => {
  assert.throws(() => resolveTarget(root, 'Nope'), /No source file/);
});

test('commands come from the allowlist', () => {
  const java = buildCommand(root, resolveTarget(root, 'MathService'));
  assert.equal(java.file, 'mvn');
  assert.deepEqual(java.args, ['-B', '-ntp', 'test', '-Dtest=com.acme.MathServiceTest']);
  const web = buildCommand(root, resolveTarget(root, 'Badge'));
  assert.deepEqual(web.args, ['node_modules/vitest/vitest.mjs', 'run', 'src/__tests__/components/Badge.test.tsx']);
});

test('API keys are removed from the environment of test runs', () => {
  const env = scrubEnv({ PATH: '/bin', GROQ_API_KEY: 'x', GITHUB_TOKEN: 'y', DB_PASSWORD: 'z' });
  assert.deepEqual(Object.keys(env).filter((k) => /KEY|TOKEN|PASSWORD/.test(k)), []);
  assert.equal(env.PATH, '/bin');
});

test('Maven output is summarised', () => {
  const target = resolveTarget(root, 'MathService');
  assert.deepEqual(summarize(target, mavenPass), { passed: true, testsRun: 2, summary: 'PASSED: 2 test(s).' });
  const failed = summarize(target, mavenFail);
  assert.equal(failed.passed, false);
  assert.match(failed.summary, /expected: 3/);
});

test('compile errors are reported', () => {
  const output = '[ERROR] COMPILATION ERROR : \n[ERROR] /p/MathServiceTest.java:[3,5] cannot find symbol\n[ERROR] -> [Help 1]';
  const r = summarize(resolveTarget(root, 'MathService'), { exitCode: 1, output });
  assert.match(r.summary, /cannot find symbol/);
  assert.doesNotMatch(r.summary, /Help 1/);
});

test('zero or skipped tests never count as a pass', () => {
  const target = resolveTarget(root, 'Badge');
  assert.equal(summarize(target, { exitCode: 0, output: 'no tests' }).passed, false);
  assert.equal(summarize(target, { exitCode: 0, output: '      Tests  1 passed | 1 skipped (2)' }).passed, false);
  assert.equal(summarize(target, { exitCode: 0, output: '      Tests  3 passed (3)' }).passed, true);
});
