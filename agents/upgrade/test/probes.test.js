import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError, recordAnswers, startApp } from '../src/app.js';
import { askApp, compare, readProbes, timeFormats } from '../src/probes.js';
import { fakeProject, put } from './helpers.js';

const probe = { name: 'one', method: 'GET', path: '/a' };
const answer = (status, body) => ({ name: 'one', status, body });
const json = (value, status = 200) => async () => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('keyOrderAndTimestampsAreNotDifferences', () => {
  const before = [answer(400, { message: 'no', timestamp: '2026-12-05T10:00:00.5Z', items: [{ a: 1, createdAt: '2026-01-01T00:00:00Z' }] })];
  const after = [answer(400, { items: [{ createdAt: '2026-02-02T11:22:33.123456Z', a: 1 }], timestamp: '2027-01-01T00:00:00Z', message: 'no' })];
  assert.deepEqual(compare(before, after), []);
});

test('aTimeThatChangesItsFormatIsADifference', () => {
  assert.equal(compare([answer(200, { timestamp: '2026-12-05T10:00:00Z' })], [answer(200, { timestamp: 1765000000 })]).length, 1);
});

test('aDateWrittenInAnotherWayIsReportedButNotCounted', () => {
  const at = (timestamp) => [answer(400, { nested: [{ timestamp }] })];
  assert.deepEqual(timeFormats(at('2026-12-05T10:00:00Z'), at('2026-12-05T10:00:07.25Z')), []);
  for (const other of ['2026-12-05T10:00:00+00:00', '2026-12-05T10:00:00']) {
    assert.deepEqual(compare(at('2026-12-05T10:00:00Z'), at(other)), [], other);
    const [line, ...more] = timeFormats(at('2026-12-05T10:00:00Z'), at(other));
    assert.deepEqual(more, []);
    assert.ok(line.startsWith('one:') && line.includes(other), line);
  }
});

test('aLostFieldIsReported', () => {
  const lines = compare([answer(400, { fieldErrors: { name: 'x' } })], [answer(400, { error: 'Bad Request' })]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /one/);
  assert.match(lines[0], /fieldErrors/);
});

test('aStatusChangeIsReported', () => {
  const lines = compare([answer(200, null)], [answer(404, null)]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /200[\s\S]*404/);
});

test('listOrderMatters', () => {
  assert.equal(compare([answer(200, [1, 2])], [answer(200, [2, 1])]).length, 1);
});

test('aVeryLongAnswerIsClipped', () => {
  const [line] = compare([answer(200, 'a'.repeat(5000))], [answer(200, 'b')]);
  assert.ok(line.length < 800);
});

test('probesAreAskedInOrderWithoutFollowingRedirects', async () => {
  const seen = [];
  const fetchFn = async (url, options) => (seen.push([url, options.method, options.body, options.redirect]), new Response('<html>', { status: 302, headers: { 'content-type': 'text/html' } }));
  const answers = await askApp('http://127.0.0.1:1', [probe, { name: 'two', method: 'POST', path: '/b', body: { n: 1 } }, { name: 'three', method: 'POST', path: '/c', body: 'not json' }], fetchFn);
  assert.deepEqual(seen.map((s) => s.slice(0, 3)), [['http://127.0.0.1:1/a', 'GET', undefined], ['http://127.0.0.1:1/b', 'POST', '{"n":1}'], ['http://127.0.0.1:1/c', 'POST', 'not json']]);
  assert.ok(seen.every((s) => s[3] === 'manual'));
  assert.deepEqual(answers[0], { name: 'one', status: 302, body: null });
});

test('badProbesAreRefused', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'probes-'));
  const file = path.join(dir, 'p.json');
  for (const list of [[], {}, [{ ...probe, path: '//evil.example' }], [{ ...probe, path: 'http://evil.example' }], [{ ...probe, method: 'PATCH' }], [{ method: 'GET', path: '/a' }]]) {
    writeFileSync(file, JSON.stringify(list));
    assert.throws(() => readProbes(file), undefined, JSON.stringify(list));
  }
  assert.throws(() => readProbes(path.join(dir, 'missing.json')), /missing/i);
});

test('theSampleProbesAreValid', () => {
  assert.equal(readProbes(fileURLToPath(new URL('../../../sample-app/upgrade-probes.json', import.meta.url))).length, 10);
});

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.kills = 0;
  child.kill = () => {
    child.kills++;
    child.exitCode = 143;
    queueMicrotask(() => child.emit('exit', 143));
    return true;
  };
  return child;
}

function builtProject() {
  const root = fakeProject();
  put(root, 'backend/target/shop-0.1.0.jar', 'jar');
  return root;
}
const built = async () => ({ exitCode: 0, output: '', timedOut: false });

test('theAppIsStartedOnThisComputerOnlyWithoutSecrets', async () => {
  const child = fakeChild();
  const spawned = [];
  process.env.UPGRADE_TEST_API_KEY = 'secret';
  try {
    const app = await startApp({ project: builtProject(), execute: built, spawnFn: (file, args, options) => (spawned.push({ file, args, options }), child), fetchFn: json({}) });
    assert.match(app.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(spawned[0].args.includes('--server.address=127.0.0.1'));
    assert.equal(spawned[0].options.env.UPGRADE_TEST_API_KEY, undefined);
    await app.stop();
    assert.equal(child.kills, 1);
  } finally {
    delete process.env.UPGRADE_TEST_API_KEY;
  }
});

test('theAppIsStoppedWhenItDiesEarly', async () => {
  const child = fakeChild();
  const spawnFn = () => {
    setTimeout(() => {
      child.stdout.emit('data', 'APPLICATION FAILED TO START: port in use\n');
      child.exitCode = 1;
      child.emit('exit', 1);
    }, 5);
    return child;
  };
  const refused = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(startApp({ project: builtProject(), execute: built, spawnFn, fetchFn: refused }), (e) => e instanceof AppError && /port in use/.test(e.output));
});

test('anAppThatNeverAnswersIsStopped', async () => {
  const child = fakeChild();
  const refused = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(startApp({ project: builtProject(), execute: built, spawnFn: () => child, fetchFn: refused, waitMs: 30 }), AppError);
  assert.equal(child.kills, 1);
});

test('aFailedBuildStartsNothing', async () => {
  const failing = async () => ({ exitCode: 1, output: '[ERROR] cannot find symbol', timedOut: false });
  await assert.rejects(startApp({ project: builtProject(), execute: failing, spawnFn: () => assert.fail('started') }), (e) => /cannot find symbol/.test(e.output));
});

test('theAppIsStoppedAfterProbing', async () => {
  let stops = 0;
  const start = async () => ({ url: 'http://127.0.0.1:1', stop: async () => void stops++ });
  await assert.rejects(recordAnswers({ project: '.', probes: [probe], start, fetchFn: async () => { throw new Error('boom'); } }), /boom/);
  assert.equal(stops, 1);
  assert.deepEqual(await recordAnswers({ project: '.', probes: [probe], start, fetchFn: json({ a: 1 }) }), [answer(200, { a: 1 })]);
  assert.equal(stops, 2);
});
