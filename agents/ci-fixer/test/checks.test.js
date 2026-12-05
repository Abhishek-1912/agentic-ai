import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from '../src/checks.js';

const project = path.join(tmpdir(), 'some-project');
const ok = { exitCode: 0, output: '' };
const stageOf = (c) => (c.file === 'mvn' ? 'mvn' : c.args[0].includes('tsc') ? 'tsc' : c.args[0].includes('vitest') ? 'vitest' : 'vite');

function runner(results = {}, seen = []) {
  return async (command) => (seen.push(command), results[stageOf(command)] ?? ok);
}
const run = (results, sides = ['backend', 'frontend'], seen) => runChecks({ project, sides, execute: runner(results, seen) });
const failed = (output) => ({ exitCode: 1, output });

test('compilerErrorsNameTheBrokenTests', async () => {
  const result = await run({ tsc: failed('src/components/Card.tsx(4,2): error TS2339: x\nsrc/__tests__/Card.test.tsx(9,1): error TS2554: y\n') });
  assert.equal(result.passed, false);
  assert.deepEqual(result.errorFiles, ['frontend/src/components/Card.tsx', 'frontend/src/__tests__/Card.test.tsx']);
  assert.deepEqual(result.brokenTests, ['frontend/src/__tests__/Card.test.tsx']);
});

test('aFailedAssertionDoesNotBreakATest', async () => {
  const result = await run({ vitest: failed(' ⎯⎯ Failed Tests 1 ⎯⎯\n FAIL  src/__tests__/Card.test.tsx > shows\nAssertionError: expected 1\n ❯ src/__tests__/Card.test.tsx:9:3\n') });
  assert.deepEqual(result.brokenTests, []);
  assert.ok(result.errorFiles.includes('frontend/src/__tests__/Card.test.tsx'));
});

test('mavenCompileErrorsBecomeProjectPaths', async () => {
  const output = `[ERROR] COMPILATION ERROR : \n[ERROR] ${project}/backend/src/main/java/com/acme/A.java:[3,5] cannot find symbol\n[ERROR] ${project}/backend/src/test/java/com/acme/ATest.java:[8,1] cannot find symbol\n[ERROR] Failed to execute goal\n`;
  const result = await run({ mvn: failed(output) });
  assert.deepEqual(result.errorFiles, ['backend/src/main/java/com/acme/A.java', 'backend/src/test/java/com/acme/ATest.java']);
  assert.deepEqual(result.brokenTests, ['backend/src/test/java/com/acme/ATest.java']);
  assert.match(result.summary, /FAILED: backend tests[\s\S]*cannot find symbol/);
});

test('aFailedSideStopsAtItsFirstFailureAndTheOtherStillRuns', async () => {
  const seen = [];
  const result = await run({ mvn: failed('boom'), tsc: failed('boom') }, ['backend', 'frontend'], seen);
  assert.deepEqual(seen.map(stageOf), ['mvn', 'tsc']);
  assert.deepEqual(result.failures.map((f) => `${f.side}:${f.stage}`), ['backend:backend tests', 'frontend:type check']);
});

test('greenChecksRunNoPackageManagerOrGit', async () => {
  const seen = [];
  const result = await run({}, ['frontend'], seen);
  assert.equal(result.passed, true);
  assert.deepEqual(seen.map(stageOf), ['tsc', 'vitest', 'vite']);
  assert.ok(seen.every((c) => !['npm', 'git'].includes(c.file)));
});
