import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAI } from '../../shared/ai.js';
import { runSync } from '../src/run.js';
import { call, CARD, controller, CONTROLLER, fakeProject, git, put, record, RECORD, TYPES } from './helpers.js';

const RENAMED = record('Long id,\n        int quantity,\n        String label');
const fixedCard = "import type { Item } from '../types';\n\nexport function Card({ item }: { item: Item }) {\n  return <p>{item.quantity}</p>;\n}\n";
const fix = () => [call('write_file', { path: CARD, content: fixedCard }), call('run_checks')];
const read = (root, file) => readFileSync(path.join(root, file), 'utf8');
const status = (root) => git(root, 'status', '--porcelain', '-uall').trimEnd();

/** Fails like the type check would: Card still uses a field that types.ts no longer has. */
const compiler = (root) => async (endpoints) => {
  const broken = endpoints && read(root, CARD).includes('item.stock') && !read(root, TYPES).includes('stock:');
  return broken ? { passed: false, summary: "FAILED: type check\nsrc/components/Card.tsx(4,20): error TS2339: 'stock'", files: [CARD] } : { passed: true, summary: 'PASSED', files: [] };
};

async function run({ change = { [RECORD]: RENAMED }, replies = fix(), answers = ['y', 'y'], reportOnly = false, check, onAsk, signals = new EventEmitter(), exit = () => {}, prepare } = {}) {
  const root = fakeProject();
  for (const [file, content] of Object.entries(change)) put(root, file, content);
  prepare?.(root);
  const asked = [];
  const logs = [];
  let modelCalls = 0;
  const ai = createAI({ provider: 'mock', mockModel: () => (modelCalls++, replies.shift() ?? {}) });
  const result = await runSync({
    ai, project: root, reportOnly, signals, exit,
    ask: async (q) => (asked.push(q), onAsk?.(), answers.shift()),
    check: check?.(root) ?? compiler(root),
    log: (type, data) => logs.push({ type, ...data }),
  });
  return { result, root, asked, logs, modelCalls };
}

test('aRenamedFieldIsSyncedAndTheBackendEditIsUntouched', async () => {
  const { result, root, asked } = await run();
  assert.equal(result.status, 'synced', result.detail);
  assert.match(read(root, TYPES), /quantity: number;/);
  assert.match(read(root, CARD), /item\.quantity/);
  assert.equal(read(root, RECORD), RENAMED);
  assert.deepEqual(result.changed.sort(), [CARD, TYPES].sort());
  assert.match(asked[1], /Keep these changes/);
});

test('noChangeMeansNoQuestionAndNoModel', async () => {
  const { result, asked, modelCalls } = await run({ change: {} });
  assert.equal(result.status, 'no-changes');
  assert.deepEqual([asked.length, modelCalls], [0, 0]);
});

test('aSafeAddedFieldIsSyncedWithoutAnyTokens', async () => {
  const { result, asked, modelCalls } = await run({ change: { [RECORD]: record('Long id,\n        int stock,\n        String label,\n        int rank') } });
  assert.equal(result.status, 'synced', result.detail);
  assert.deepEqual([asked.length, modelCalls, result.usage.input], [2, 0, 0]);
});

test('reportOnlyWritesNothingEvenWithADirtyFrontend', async () => {
  const { result, root, asked, logs } = await run({ reportOnly: true, prepare: (r) => put(r, CARD, 'export const x = 1;\n') });
  assert.equal(result.status, 'report');
  assert.equal(asked.length, 0);
  assert.match(logs.find((l) => l.type === 'report').text, /stock: removed/);
  assert.equal(read(root, TYPES).includes('quantity'), false);
});

test('uncommittedBackendWorkSurvivesRejectFailureAndInterrupt', async () => {
  const signals = new EventEmitter();
  let asks = 0;
  const cases = [
    { answers: ['n'] },
    { answers: ['y'], replies: [call('give_up', { reason: 'stuck' })] },
    { answers: ['y', 'n'], signals, onAsk: () => ++asks === 2 && signals.emit('SIGINT') },
  ];
  for (const options of cases) {
    const { root } = await run(options);
    assert.equal(read(root, RECORD), RENAMED);
    assert.equal(status(root), ` M ${RECORD}`);
  }
});

test('withoutATerminalNothingIsWritten', async () => {
  const { result, root } = await run({ answers: [undefined] });
  assert.equal(result.status, 'rejected');
  assert.equal(status(root), ` M ${RECORD}`);
});

test('onlyAClearNoMakesAFieldNonNull', async () => {
  const change = { [RECORD]: record('Long id,\n        int stock,\n        String label,\n        String sku') };
  for (const [answer, expected] of [['n', /sku: string;/], [undefined, /sku: string \| null;/], ['maybe', /sku: string \| null;/]]) {
    const { root, asked } = await run({ change, answers: [answer, 'y', 'y'] });
    assert.match(asked[0], /Can ItemResponse\.sku be null/);
    assert.match(read(root, TYPES), expected, String(answer));
  }
});

test('aFrontendAlreadyBrokenStopsBeforeWriting', async () => {
  const { result, root, asked } = await run({ check: () => async () => ({ passed: false, summary: 'FAILED: frontend tests', files: [] }) });
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /already/);
  assert.equal(asked.length, 0);
  assert.equal(status(root), ` M ${RECORD}`);
});

test('refusingTheFinalReviewRestoresAndSavesTheAttempt', async () => {
  const { result, root } = await run({ answers: ['y', 'n'] });
  assert.equal(result.status, 'rejected');
  assert.equal(status(root), ` M ${RECORD}`);
  assert.ok(result.rejectedAttempt[CARD]);
});

test('aMovedUrlLetsTheModelFixTheClient', async () => {
  const CLIENT = 'frontend/src/api/client.ts';
  let content;
  const check = (root) => async (endpoints) => {
    const stale = endpoints && read(root, CLIENT).includes('/api/items');
    return stale ? { passed: false, summary: 'FAILED: URL check', files: [CLIENT] } : { passed: true, summary: 'PASSED', files: [] };
  };
  const replies = [{ get toolCalls() { return [{ id: 'w', name: 'write_file', args: { path: CLIENT, content } }]; } }, call('run_checks')];
  const { result } = await run({ change: { [CONTROLLER]: controller('/api/things') }, replies, check, prepare: (r) => (content = read(r, CLIENT).replaceAll('/api/items', '/api/things')) });
  assert.equal(result.status, 'synced', result.detail);
});

test('aDirtyFrontendIsRefused', async () => {
  const { result } = await run({ prepare: (r) => put(r, CARD, 'export const x = 1;\n') });
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /uncommitted/);
});

test('theCommandLineShowsUsageAndRefusesABadBase', () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  assert.match(spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }).stdout, /Usage:/);
  const out = spawnSync(process.execPath, [cli, '--project', fakeProject(), '--base', 'nope', '--report-only', '--provider', 'mock'], { encoding: 'utf8' });
  assert.equal(out.status, 1);
  assert.match(out.stdout, /Cannot compare with "nope"/);
});
