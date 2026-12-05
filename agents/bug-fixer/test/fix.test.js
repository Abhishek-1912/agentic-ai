import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createAI } from '../../shared/ai.js';
import { fixBug } from '../src/fix.js';
import { workspaceFor } from '../src/workspace.js';
import { call, diagnosis, fakeProject, javaTest, NEW_TEST, SRC, WIDGET } from './helpers.js';

const OTHER = `${SRC}/Other.java`;
const red = { passed: false, summary: 'FAILED new test' };
const green = { passed: true, summary: 'PASSED' };

async function run(replies, { tests = [], checks = [], allow = true, maxTurns } = {}) {
  const root = fakeProject();
  const seen = [];
  const asked = [];
  const count = { test: 0, checks: 0 };
  const ai = createAI({ provider: 'mock', mockModel: (r) => (seen.push(structuredClone(r.messages)), replies.shift() ?? {}) });
  const workspace = workspaceFor(root, NEW_TEST);
  workspace.write(NEW_TEST, javaTest);
  workspace.freeze(NEW_TEST);
  workspace.addFile({ path: WIDGET, action: 'edit' });
  const result = await fixBug({
    ai, project: root, error: 'boom', diagnosis, failure: 'it fails', workspace, log: () => {}, maxTurns,
    runTest: async () => (count.test++, tests.shift() ?? green),
    runChecks: async () => (count.checks++, checks.shift() ?? green),
    approveFile: async (entry) => (asked.push(entry.path), allow),
  });
  return { result, seen, asked, count, root };
}

const fix = () => call('write_file', { path: WIDGET, content: 'class Widget {}' });

test('successNeedsTheNewTestAndThenAllChecks', async () => {
  const { result, count, seen } = await run([fix(), call('run_checks'), call('run_checks')], { tests: [red, green] });
  assert.equal(result.passed, true);
  assert.deepEqual(count, { test: 2, checks: 1 });
  assert.match(seen[2].at(-1).content, /FAILED new test/);
  assert.match(seen[0][0].content, /widget line 1/);
});

test('theNewTestAndExistingTestsCannotBeWritten', async () => {
  const { seen, root } = await run([call('write_file', { path: NEW_TEST, content: 'x' }), call('write_file', { path: 'backend/src/test/java/com/acme/WidgetTest.java', content: 'x' }), call('give_up', { reason: 'no' })]);
  assert.match(seen[1].at(-1).content, /frozen/);
  assert.match(seen[2].at(-1).content, /not in the approved plan/);
  assert.equal(readFileSync(path.join(root, NEW_TEST), 'utf8'), javaTest);
});

test('anotherSourceFileNeedsTheUserAndATestIsRefusedWithoutAsking', async () => {
  const { asked, seen } = await run([
    call('request_file', { path: 'backend/src/test/java/com/acme/WidgetTest.java', reason: 'r' }),
    call('request_file', { path: OTHER, reason: 'r' }),
    call('write_file', { path: OTHER, content: 'class Other {}' }),
    call('give_up', { reason: 'no' }),
  ]);
  assert.deepEqual(asked, [OTHER]);
  assert.match(seen[3].at(-1).content, /Wrote/);
});

test('uncheckedWritesOnTheLastTurnAreCheckedOnce', async () => {
  const { result, count } = await run([fix()], { maxTurns: 1 });
  assert.equal(result.passed, true);
  assert.equal(count.checks, 1);
});

test('givingUpFails', async () => {
  const { result } = await run([call('give_up', { reason: 'cannot' })]);
  assert.deepEqual([result.passed, result.reason], [false, 'cannot']);
});
