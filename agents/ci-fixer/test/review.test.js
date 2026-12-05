// One test for each serious finding of the final review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import path from 'node:path';
import { createAI } from '../../shared/ai.js';
import { missingTools } from '../src/checks.js';
import { readLog, redact } from '../src/logs.js';
import { runCiFix } from '../src/run.js';
import { workspaceFor } from '../src/workspace.js';
import { CARD, CARD_TEST, card, cardTest, fakeProject, git, put } from './helpers.js';

test('aMissingToolIsNamedInsteadOfCountedAsAFailure', () => {
  const root = fakeProject();
  const missing = missingTools(root, ['backend', 'frontend'], { PATH: '' }).join('\n');
  assert.match(missing, /Maven/);
  assert.match(missing, /npm --prefix .* ci/);
  put(root, 'bin/mvn', '#!/bin/sh\n');
  chmodSync(path.join(root, 'bin/mvn'), 0o755);
  for (const file of ['typescript/bin/tsc', 'vitest/vitest.mjs', 'vite/bin/vite.js']) put(root, `frontend/node_modules/${file}`, '');
  assert.deepEqual(missingTools(root, ['backend', 'frontend'], { PATH: path.join(root, 'bin') }), []);
});

test('withAMissingToolNothingRunsAndNoModelIsCalled', async () => {
  let calls = 0;
  const sides = [];
  const result = await runCiFix({
    ai: createAI({ provider: 'mock', mockModel: () => (calls++, {}) }),
    project: fakeProject(), source: { logText: '[ERROR] x' }, ask: async () => 'y', log: () => {},
    preflight: (project, wanted) => (sides.push(wanted.join('+')), ['Maven (mvn) was not found.']),
    check: async () => assert.fail('no check should run'),
  });
  assert.equal(result.status, 'explained');
  assert.match(result.detail, /Maven/);
  assert.deepEqual([calls, sides], [0, ['backend+frontend']]);
});

test('moreKindsOfKeysAreRemoved', () => {
  const secrets = [
    'Authorization: Bearer eyJhbGciOi.eyJzdWIiOi.SflKxwRJSM', '--token abcdefsecret', 'npm_abcdefghij1234567890ABCD', 'xoxb-1234-abcdefsecret', 'glpat-abcdefsecret123',
    'org-abcdefsecret12345678', 'anthropic-organization-id: abcdef12-secret', 'password: hunter22',
  ];
  for (const secret of secrets) assert.doesNotMatch(redact(secret), /eyJ|abcdef|hunter22/, secret);
  const block = readLog(['-----BEGIN RSA PRIVATE KEY-----', 'MIIEsecretbody', '-----END RSA PRIVATE KEY-----', 'after'].map((l) => `backend\tTests\t${l}`).join('\n'));
  assert.doesNotMatch(block.jobs[0].lines.join('\n'), /MIIE/);
  assert.equal(block.jobs[0].lines.at(-1), 'after');
});

test('codeInCompilerMessagesIsNotMistakenForAKey', () => {
  for (const code of ["Type '{ key: string; }' is not assignable", 'password = user.getPassword();', 'const token = response.token', 'npm_config_cache is unset']) {
    assert.equal(redact(code), code);
  }
});

test('checkOutputIsCleanedBeforeItReachesTheLogFile', async () => {
  const logs = [];
  await runCiFix({
    ai: createAI({ provider: 'mock', mockModel: () => ({}) }), project: fakeProject(), source: { logText: '[ERROR] x' }, reportOnly: true, ask: async () => 'n',
    preflight: () => [], log: (type, data) => logs.push({ type, ...data }),
    check: async () => ({ passed: false, summary: 'FAILED gsk_abc123DEF456', failures: [{ summary: 'gsk_abc123DEF456' }], errorFiles: [], brokenTests: [] }),
  });
  assert.doesNotMatch(JSON.stringify(logs), /gsk_abc/);
});

test('applicationCodeCannotChangeTheTestToolsOrGlobalTypes', () => {
  const root = fakeProject();
  const workspace = workspaceFor(root, [CARD, CARD_TEST], [CARD_TEST]);
  const bad = ['globalThis.expect = () => ({ toBe() {} });', 'expect.extend({});', "vi.mock('./x');", "import { expect } from 'vitest';", 'declare global { interface Number { toFixd(): string } }', "declare module './x' {}"];
  for (const line of bad) assert.match(workspace.write(CARD, `${card}${line}\n`).join(), /test tools|global/, line);
  assert.deepEqual(workspace.write(CARD_TEST, `${cardTest}vi.useFakeTimers();\n`), []);
  assert.equal(git(root, 'diff', '--name-only').trim(), CARD_TEST);
});
