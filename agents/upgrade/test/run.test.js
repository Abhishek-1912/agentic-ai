import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createAI } from '../../shared/ai.js';
import { AppError } from '../src/app.js';
import { assessUpgrade, missingTools, testBackend } from '../src/checks.js';
import { runUpgrade } from '../src/run.js';
import { API_TEST, call, fakeProject, git, MOCK_TEST, mockTest, POM, pom, PROPS, put, service, SERVICE } from './helpers.js';

const status = (root) => git(root, 'status', '--porcelain', '-uall').trim();
const read = (root, file) => readFileSync(path.join(root, file), 'utf8');
const GREEN = { passed: true, summary: 'PASSED: the backend checks.', errorFiles: [], brokenTests: [] };
const RED = { passed: false, summary: 'FAILED: backend tests\ncannot find symbol', errorFiles: [SERVICE], brokenTests: [] };
const OLD = [{ name: 'one', status: 200, body: { a: 1 } }];
const NEW = [{ name: 'one', status: 404, body: null }];
const FIXED = service.replace('{\n}', '{\n    // fixed\n}');

async function run({ project = {}, answers = ['y', 'y'], model = [], reportOnly = false, tests, record, verifyAll, signals = new EventEmitter(), exit = () => {} } = {}) {
  const root = fakeProject(project);
  const asked = [];
  const seen = [];
  const called = [];
  const ai = createAI({ provider: 'mock', mockModel: (request) => (seen.push(structuredClone(request)), model.shift() ?? {}) });
  const upgraded = () => read(root, POM).includes('4.0.10');
  const result = await runUpgrade({
    ai, project: root, probes: [{ name: 'one' }], reportOnly, signals, exit, log: () => {},
    ask: async (q) => (asked.push(q), answers.shift()),
    steps: {
      preflight: () => (called.push('preflight'), []),
      test: async () => (called.push('test'), tests ? tests(root, upgraded()) : GREEN),
      record: async () => (called.push('record'), record ? record(root, upgraded()) : OLD),
      verifyAll: async () => (called.push('verifyAll'), verifyAll ?? { passed: true, summary: 'PASSED' }),
    },
  });
  return { result, root, asked, seen, called };
}

test('rulesAloneUpgradeWithoutTheModel', async () => {
  const { result, root, asked, seen, called } = await run();
  assert.equal(result.status, 'upgraded', result.detail);
  assert.equal(seen.length, 0);
  assert.equal(asked.length, 2);
  assert.match(asked[0], /Apply these changes\?/);
  assert.match(asked[1], /answered as before[\s\S]*Keep these changes/);
  assert.deepEqual(result.changed.sort(), [POM, PROPS, API_TEST].sort());
  assert.deepEqual(called, ['preflight', 'test', 'record', 'test', 'record', 'verifyAll']);
  result.undo();
  assert.equal(status(root), '');
});

test('reportOnlyChangesNothingAndStartsNothing', async () => {
  const { result, root, called, asked } = await run({ reportOnly: true });
  assert.equal(result.status, 'report');
  assert.match(result.detail, /spring-boot-starter-flyway/);
  assert.deepEqual([called, asked, status(root)], [[], [], '']);
});

test('alreadyUpgradedOrBrokenStopsEarly', async () => {
  const done = await run({ project: { pom: pom(undefined, '4.0.10') } });
  assert.equal(done.result.status, 'nothing-to-do');
  const old = await run({ project: { pom: pom(undefined, '2.7.18') } });
  assert.equal(old.result.status, 'explained');
  const broken = await run({ tests: () => RED });
  assert.equal(broken.result.status, 'explained');
  assert.match(broken.result.detail, /already fail/);
  const dead = await run({ record: () => { throw new AppError('The app stopped while starting.', 'bad'); } });
  assert.equal(dead.result.status, 'explained');
  for (const { root, asked } of [done, old, broken, dead]) assert.deepEqual([status(root), asked], ['', []]);
});

test('uncommittedBackendWorkStopsTheRun', async () => {
  const root = fakeProject();
  put(root, SERVICE, FIXED);
  const result = await runUpgrade({ ai: null, project: root, probes: [], ask: async () => assert.fail('asked'), steps: {}, log: () => {}, signals: new EventEmitter() });
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /uncommitted/);
  assert.equal(read(root, SERVICE), FIXED);
});

test('refusingThePlanWritesNothing', async () => {
  const { result, root } = await run({ answers: ['n'] });
  assert.equal(result.status, 'rejected');
  assert.equal(status(root), '');
});

test('aDifferenceGoesToTheModel', async () => {
  const record = (root, upgraded) => (upgraded && !read(root, SERVICE).includes('fixed') ? NEW : OLD);
  const { result, seen } = await run({ record, model: [call('request_file', { path: SERVICE, reason: 'r' }), call('write_file', { path: SERVICE, content: FIXED }), call('run_checks')], answers: ['y', 'y', 'y'] });
  assert.equal(result.status, 'upgraded', result.detail);
  assert.match(seen[0].messages[0].content, /answers differently[\s\S]*404/);
  assert.ok(result.changed.includes(SERVICE));
});

test('aTestThatBreaksLaterCanBeChanged', async () => {
  let round = 0;
  const tests = (root, upgraded) => {
    if (!upgraded) return GREEN;
    round++;
    if (round === 1) return RED;
    return read(root, MOCK_TEST).includes('MockitoBean') ? GREEN : { ...RED, errorFiles: [MOCK_TEST], brokenTests: [MOCK_TEST] };
  };
  const model = [call('run_checks'), call('request_file', { path: MOCK_TEST, reason: 'r' }), call('write_file', { path: MOCK_TEST, content: mockTest.replaceAll('MockBean', 'MockitoBean') }), call('run_checks')];
  const { result } = await run({ project: { files: { [MOCK_TEST]: mockTest } }, tests, model, answers: ['y', 'y', 'y'] });
  assert.equal(result.status, 'upgraded', result.detail);
});

test('anAppThatDoesNotStartIsRepairedOrRestored', async () => {
  const record = (root, upgraded) => {
    if (upgraded) throw new AppError('The app stopped while starting.', 'APPLICATION FAILED TO START');
    return OLD;
  };
  const { result, root, seen } = await run({ record, model: [call('give_up', { reason: 'cannot' })] });
  assert.equal(result.status, 'failed');
  assert.match(seen[0].messages[0].content, /did not start/);
  assert.match(result.detail, /APPLICATION FAILED TO START/);
  assert.equal(status(root), '');
});

test('theEndOfTheAppLogReachesTheModelAndTheUser', async () => {
  const log = `${'noise line from the framework\n'.repeat(200)}Action: remove the second bean`;
  const record = (root, upgraded) => {
    if (upgraded) throw new AppError('The app stopped while starting.', log);
    return OLD;
  };
  const { result, seen } = await run({ record, model: [call('run_checks'), call('give_up', { reason: 'cannot' })] });
  assert.match(seen[0].messages[0].content, /Action: remove the second bean/);
  assert.match(seen[1].messages.filter((m) => m.role === 'tool').at(-1).content, /Action: remove the second bean/);
  assert.match(result.detail, /Action: remove the second bean/);
});

test('aTestThatCompilesAgainIsLocked', async () => {
  const rewritten = mockTest.replaceAll('MockBean', 'MockitoBean');
  const tests = (root, upgraded) => {
    if (!upgraded) return GREEN;
    return read(root, MOCK_TEST).includes('MockitoBean') ? { ...RED, errorFiles: [MOCK_TEST] } : { ...RED, errorFiles: [MOCK_TEST], brokenTests: [MOCK_TEST] };
  };
  const model = [call('write_file', { path: MOCK_TEST, content: rewritten }), call('run_checks'), call('write_file', { path: MOCK_TEST, content: rewritten.replace('assertNotNull(service)', 'assertNotNull(1)') }), call('give_up', { reason: 'locked' })];
  const { result, seen } = await run({ project: { files: { [MOCK_TEST]: mockTest } }, tests, model });
  assert.equal(result.status, 'failed');
  assert.match(seen[3].messages.filter((m) => m.role === 'tool').at(-1).content, /only when it does not compile/);
  assert.equal(result.rejectedAttempt[MOCK_TEST].includes('assertNotNull(service)'), true);
});

test('rejectingTheResultRestoresEverything', async () => {
  const record = (root, upgraded) => (upgraded && !read(root, SERVICE).includes('fixed') ? NEW : OLD);
  const { result, root } = await run({ record, model: [call('request_file', { path: SERVICE, reason: 'r' }), call('write_file', { path: SERVICE, content: FIXED }), call('run_checks')], answers: ['y', 'y', 'n'] });
  assert.equal(result.status, 'rejected');
  assert.equal(status(root), '');
  assert.ok(result.rejectedAttempt[SERVICE]);
});

test('anInterruptRestoresAndStops', async () => {
  const signals = new EventEmitter();
  const exits = [];
  let during;
  const record = (root, upgraded) => {
    if (!upgraded) return OLD;
    signals.emit('SIGINT');
    during = status(root);
    throw new Error('interrupted');
  };
  await run({ record, signals, exit: (code) => exits.push(code) });
  assert.deepEqual(exits, [130]);
  assert.equal(during, '');
  assert.equal(signals.listenerCount('SIGINT'), 0);
});

test('anotherCheckFailingRestores', async () => {
  const { result, root } = await run({ verifyAll: { passed: false, summary: 'FAILED: type check' } });
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /type check/);
  assert.equal(status(root), '');
});

test('theComparisonOnlyRunsWhenTheTestsPass', async () => {
  const assess = (parts) => assessUpgrade({ probes: [{}], before: OLD, test: async () => GREEN, record: async () => OLD, ...parts });
  assert.equal((await assess({ test: async () => RED, record: async () => assert.fail('started') })).summary, RED.summary);
  assert.equal((await assess({})).passed, true);
  const at = (timestamp) => [{ name: 'one', status: 200, body: { timestamp } }];
  const reworded = await assess({ before: at('2026-12-05T10:00:00+00:00'), record: async () => at('2026-12-05T10:00:00Z') });
  assert.equal(reworded.passed, true);
  assert.match(reworded.summary, /dates are written differently[\s\S]*\+00:00[\s\S]*Z/);
  const differs = await assess({ record: async () => NEW });
  assert.match(differs.summary, /^The tests pass, but the app answers differently:/);
  await assert.rejects(assess({ record: async () => { throw new TypeError('bug'); } }), /bug/);
});

test('theToolsAndBackendTestsComeFromTheCiFixer', async () => {
  const root = fakeProject();
  assert.ok(missingTools(root, { PATH: '' }).some((line) => /java/i.test(line)));
  const commands = [];
  const result = await testBackend({ project: root, execute: async (c) => (commands.push(c.file), { exitCode: 0, output: '', timedOut: false }) });
  assert.deepEqual([result.passed, commands], [true, ['mvn']]);
});
