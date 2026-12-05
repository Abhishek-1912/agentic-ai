import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createAI } from '../../shared/ai.js';
import { judge, reproduce } from '../src/reproduce.js';
import { testTarget } from '../src/rules.js';
import { workspaceFor } from '../src/workspace.js';
import { call, diagnosis, fakeProject, javaTest, mavenFail, mavenPass, NEW_TEST, REACT, REACT_TEST } from './helpers.js';

const java = testTarget(NEW_TEST);
const trace = { exception: 'NullPointerException', message: '', locations: [] };

test('aFailureWithTheSameExceptionCounts', () => {
  assert.equal(judge(java, mavenFail, trace).reproduced, true);
});

test('otherOutcomesDoNotCount', () => {
  const why = (run) => {
    const verdict = judge(java, run, trace);
    assert.equal(verdict.reproduced, false);
    return verdict.why;
  };
  assert.match(why(mavenPass), /passes/);
  assert.match(why({ exitCode: 1, output: '[ERROR] COMPILATION ERROR :\n[ERROR] cannot find symbol NullPointerException' }), /did not compile or run/);
  assert.match(why({ exitCode: 1, output: mavenFail.output.replaceAll('NullPointer', 'IllegalState') }), /different reason/);
  assert.match(why({ ...mavenFail, timedOut: true }), /timed out/);
  assert.match(why({ exitCode: 1, output: mavenFail.output.replace('Skipped: 0', 'Skipped: 1') }), /skipped/);
});

test('withoutAnExceptionNameAnyRealFailureCounts', () => {
  assert.equal(judge(java, mavenFail, { ...trace, exception: null }).reproduced, true);
});

async function loop({ replies, runs, d = diagnosis }) {
  const root = fakeProject();
  const seen = [];
  const commands = [];
  const ai = createAI({ provider: 'mock', mockModel: (r) => (seen.push(structuredClone(r.messages)), replies.shift() ?? {}) });
  const workspace = workspaceFor(root, d.test);
  const result = await reproduce({ ai, project: root, error: 'boom', trace, diagnosis: d, workspace, log: () => {}, execute: async (c) => (commands.push(c), runs.shift()) });
  return { result, seen, commands, root };
}

test('aTestWithoutAssertionsOrDisabledIsNeverRun', async () => {
  const noAssert = javaTest.replace('assertThat(new Widget()).isNotNull();', 'new Widget();');
  const disabled = javaTest.replace('@Test', '@Disabled @Test');
  const { result, commands, seen, root } = await loop({ replies: [call('write_test', { content: noAssert }), call('write_test', { content: disabled }), call('write_test', { content: javaTest })], runs: [mavenFail] });
  assert.equal(result.reproduced, true);
  assert.equal(commands.length, 1);
  assert.match(seen[1].at(-1).content, /assertion/);
  assert.match(seen[2].at(-1).content, /disabling/);
  assert.ok(existsSync(path.join(root, NEW_TEST)));
});

test('itStopsAfterThreeAttempts', async () => {
  const write = () => call('write_test', { content: javaTest });
  const { result, commands } = await loop({ replies: [write(), write(), write(), write()], runs: [mavenPass, mavenPass, mavenPass, mavenPass] });
  assert.equal(result.reproduced, false);
  assert.match(result.failure, /passes/);
  assert.equal(commands.length, 3);
});

test('aReactTestWithItsOwnTypeErrorIsRejected', async () => {
  const content = "import { it, expect } from 'vitest';\nit('shows', () => { expect(1).toBe(2); });\n";
  const vitest = { exitCode: 1, output: '⎯⎯ Failed Tests 1 ⎯⎯\nNullPointerException\n      Tests  1 failed (1)\n' };
  const own = { exitCode: 2, output: 'src/__tests__/PageBug.test.tsx(2,1): error TS2304: nope' };
  const other = { exitCode: 2, output: 'src/components/Page.tsx(2,1): error TS2339: the bug' };
  const { result, seen } = await loop({ d: { ...diagnosis, files: [REACT], test: REACT_TEST }, replies: [call('write_test', { content }), call('write_test', { content })], runs: [vitest, own, vitest, other] });
  assert.equal(result.reproduced, true);
  assert.match(seen[1].at(-1).content, /type error/i);
});
