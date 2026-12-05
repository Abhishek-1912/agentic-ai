import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createAI } from '../../shared/ai.js';
import { estimateTokens } from '../../shared/history.js';
import { fixSync } from '../src/fix.js';
import { workspaceFor } from '../src/workspace.js';
import { call, CARD, CLIENT, fakeProject, put, RECORD, TYPES } from './helpers.js';

const card = "import type { Item } from '../types';\n\nexport function Card({ item }: { item: Item }) {\n  return <p>{item.quantity}</p>;\n}\n";
const TEST = 'frontend/src/__tests__/Card.test.tsx';
const failing = { passed: false, summary: "FAILED: type check\nsrc/components/Card.tsx(4,20): error TS2339: Property 'stock' does not exist", files: [CARD] };
const changes = [
  { kind: 'field-removed', severity: 'breaking', text: 'ItemResponse.stock: removed' },
  { kind: 'possible-rename', severity: 'warning', text: 'ItemResponse.quantity: possibly renamed from stock', from: 'stock', to: 'quantity' },
];

function setup({ replies = [], answers = [], limit, files = [CARD], root = fakeProject(), check = async () => ({ passed: true, summary: 'PASSED', files: [] }) } = {}) {
  const requests = [];
  const asked = [];
  const ai = createAI({ provider: 'mock', mockModel: (r) => (requests.push(structuredClone(r)), replies.shift() ?? {}) });
  if (limit) ai.maxInputTokens = limit;
  const workspace = workspaceFor(root, files);
  const go = (extra = {}) => fixSync({ ai, project: root, changes, first: failing, workspace, check, approveFile: async (e) => (asked.push(e.path), answers.shift() ?? false), log: () => {}, ...extra });
  return { root, workspace, go, requests, asked };
}

test('addingAnyOrATsCommentIsRefused', () => {
  const { workspace } = setup();
  for (const bad of ['const x = item as any;', 'let x: any;', 'const y: any[] = [];', 'const z = new Map<string, any>();', '// @ts-ignore\nitem.stock;', '// @ts-expect-error\nitem.stock;']) {
    assert.match(workspace.write(CARD, `${card}${bad}\n`).join(), /any|ts-/, bad);
  }
  assert.deepEqual(workspace.write(CARD, `${card}// works with any item\n`), []);
});

test('aFileThatAlreadyHadOneMayKeepIt', () => {
  const root = fakeProject();
  put(root, CARD, 'export const a = 1 as any;\n');
  const { workspace } = setup({ root });
  assert.deepEqual(workspace.write(CARD, 'export const b = 2 as any;\n'), []);
  assert.equal(workspace.write(CARD, 'export const b = 2 as any;\nexport const c = 3 as any;\n').length, 1);
});

test('typesAndBackendAndNewFilesCannotBeWritten', () => {
  const { workspace } = setup();
  for (const file of [TYPES, RECORD, 'frontend/src/New.tsx', 'frontend/src/test-setup.ts', 'frontend/package.json']) {
    assert.ok(workspace.addFile({ path: file, action: 'edit' }).length, file);
  }
});

test('typesAreWrittenOnceByCodeAndUndoneWithTheRest', () => {
  const { workspace, root } = setup();
  const before = readFileSync(path.join(root, TYPES), 'utf8');
  assert.deepEqual(workspace.writeTypes('export interface Item { id: number }\n'), []);
  assert.match(workspace.write(TYPES, 'export {};\n').join(), /frozen/);
  workspace.write(CARD, card);
  assert.deepEqual(workspace.changed().sort(), [CARD, TYPES].sort());
  workspace.restore();
  assert.equal(readFileSync(path.join(root, TYPES), 'utf8'), before);
});

test('aTestFileCannotLoseAssertions', () => {
  const root = fakeProject();
  put(root, TEST, "it('a', () => { expect(1).toBe(1); expect(2).toBe(2); });\n");
  const { workspace } = setup({ root, files: [TEST] });
  assert.match(workspace.write(TEST, "it('a', () => { expect(1).toBe(1); });\n").join(), /fewer assertions/);
});

test('theRequestShowsTheChangesTheErrorsAndTheFiles', async () => {
  const { go, requests } = setup({ replies: [call('write_file', { path: CARD, content: card }), call('run_checks')] });
  assert.equal((await go()).passed, true);
  const text = requests[0].messages[0].content;
  assert.match(text, /possibly renamed from stock/);
  assert.match(text, /TS2339/);
  assert.match(text, /item\.stock/);
  assert.match(text, /export interface Item/);
});

test('theFirstRequestFitsTheTokenLimit', async () => {
  const root = fakeProject();
  const big = `${'// a fairly long line of existing code in this component\n'.repeat(400)}`;
  for (const file of [CARD, CLIENT, TEST]) put(root, file, big);
  const { go, requests } = setup({ root, files: [CARD, CLIENT, TEST], limit: 4500 });
  await go({ maxTurns: 1 });
  const size = estimateTokens([requests[0].system, requests[0].tools, requests[0].messages]);
  assert.ok(size <= 4500, String(size));
});

test('anExtraFileNeedsTheUser', async () => {
  const { go, asked, root } = setup({ answers: [false], replies: [call('request_file', { path: CLIENT, reason: 'url' }), call('write_file', { path: CLIENT, content: 'export {};\n' }), call('give_up', { reason: 'stuck' })] });
  const result = await go();
  assert.deepEqual(asked, [CLIENT]);
  assert.equal(result.passed, false);
  assert.match(readFileSync(path.join(root, CLIENT), 'utf8'), /listItems/);
});

test('aFileThatStartsFailingBecomesEditable', async () => {
  const results = [{ passed: false, summary: 'FAILED: URL check', files: [CLIENT] }, { passed: true, summary: 'PASSED', files: [] }];
  const { go, asked } = setup({ replies: [call('run_checks'), call('write_file', { path: CLIENT, content: 'export {};\n' }), call('run_checks')], check: async () => results.shift() });
  assert.equal((await go()).passed, true);
  assert.deepEqual(asked, []);
});

test('aMovedUrlTellsTheModelTheNewOne', async () => {
  const moved = [
    { kind: 'endpoint-removed', severity: 'breaking', text: 'GET /api/items was removed or changed' },
    { kind: 'endpoint-added', severity: 'safe', text: 'GET /api/things was added' },
    { kind: 'field-added', severity: 'safe', record: 'ItemResponse', text: 'ItemResponse.rank: added (int)' },
  ];
  const { go, requests } = setup();
  await go({ changes: moved, maxTurns: 1 });
  assert.match(requests[0].messages[0].content, /GET \/api\/things was added/);
  assert.doesNotMatch(requests[0].messages[0].content, /rank/);
});
