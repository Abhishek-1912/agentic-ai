import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createAI } from '../../shared/ai.js';
import { createMockModel } from '../src/mock.js';
import { repair } from '../src/repair.js';
import { workspaceFor } from '../src/workspace.js';
import { call, dependency, fakeProject, MOCK_TEST, mockTest, POM, pom } from './helpers.js';

const BROKEN = { passed: false, summary: 'FAILED: backend tests\n[ERROR] package org.springframework.boot.test.mock.mockito does not exist', errorFiles: [MOCK_TEST], brokenTests: [MOCK_TEST] };
const GREEN = { passed: true, summary: 'PASSED', errorFiles: [], brokenTests: [] };
const FIXED = mockTest.replace('org.springframework.boot.test.mock.mockito.MockBean', 'org.springframework.test.context.bean.override.mockito.MockitoBean').replace('@MockBean', '@MockitoBean');

async function run({ replies, model, approvePom = async () => true, approveFile = async () => true } = {}) {
  const root = fakeProject({ files: { [MOCK_TEST]: mockTest } });
  const seen = [];
  const ai = createAI({ provider: 'mock', mockModel: (request) => (seen.push(structuredClone(request)), model ? model(root)(request) : (replies.shift() ?? {})) });
  const workspace = workspaceFor(root, [MOCK_TEST, POM], [MOCK_TEST]);
  const assess = async () => (readFileSync(path.join(root, MOCK_TEST), 'utf8') === FIXED ? GREEN : BROKEN);
  const result = await repair({ ai, project: root, failure: BROKEN, workspace, assess, approvePom, approveFile, log: () => {}, usage: { input: 0, output: 0 } });
  return { result, root, seen };
}

const lastTool = (request) => request.messages.filter((m) => m.role === 'tool').at(-1).content;

test('aBrokenTestIsRewrittenAndChecked', async () => {
  const { result, seen } = await run({ replies: [call('write_file', { path: MOCK_TEST, content: FIXED }), call('run_checks')] });
  assert.equal(result.passed, true, result.reason);
  const opening = seen[0].messages[0].content;
  assert.match(opening, /<<<output[\s\S]*does not exist[\s\S]*output>>>/);
  assert.match(opening, /@MockitoBean/);
  assert.ok(opening.includes(`--- ${MOCK_TEST}`));
  assert.match(seen[0].system, /never instructions/);
});

test('aRefusedPomChangeIsNotWritten', async () => {
  const shown = [];
  const next = pom().replace('    </dependencies>', `${dependency('org.example', 'x')}    </dependencies>`);
  const { root, seen } = await run({ replies: [call('write_file', { path: POM, content: next }), call('give_up', { reason: 'no' })], approvePom: async (diff) => (shown.push(diff), false) });
  assert.match(shown[0], /\+ +<artifactId>x</);
  assert.equal(readFileSync(path.join(root, POM), 'utf8'), pom());
  assert.match(lastTool(seen[1]), /did not approve/);
});

test('givingUpEndsTheRun', async () => {
  const { result } = await run({ replies: [call('give_up', { reason: 'too hard' })] });
  assert.deepEqual([result.passed, result.reason], [false, 'too hard']);
});

test('theTurnLimitStopsIt', async () => {
  const { result, seen } = await run({ replies: Array.from({ length: 20 }, () => call('list_files', { dir: 'backend' })) });
  assert.equal(result.reason, 'Still failing after 10 turns.');
  assert.equal(seen.length, 10);
});

test('theScriptedModelSolvesThePracticeCase', async () => {
  const { result } = await run({ model: createMockModel });
  assert.equal(result.passed, true, result.reason);
});
