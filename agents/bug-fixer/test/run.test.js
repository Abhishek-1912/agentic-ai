import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAI } from '../../shared/ai.js';
import { runBugFix, trimError } from '../src/run.js';
import { call, diagnosis, fakeProject, javaTest, mavenFail, mavenPass, NEW_TEST, WIDGET } from './helpers.js';

const error = 'java.lang.NullPointerException: boom\n  at com.acme.Widget.go(Widget.java:12)';
const status = (root) => execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: root, encoding: 'utf8' });
const happy = () => [call('submit_diagnosis', diagnosis), call('write_test', { content: javaTest }), call('write_file', { path: WIDGET, content: 'class Widget {}' }), call('run_checks')];

async function run({ replies = happy(), answers = ['y', 'y'], runs = [mavenFail, mavenPass], checks = [], onAsk, signals = new EventEmitter(), exit = () => {} } = {}) {
  const root = fakeProject({ git: true });
  const logs = [];
  const asked = [];
  const ai = createAI({ provider: 'mock', mockModel: (r) => replies.shift() ?? {} });
  const result = await runBugFix({
    ai, project: root, error, signals, exit,
    ask: async (q) => (asked.push({ q, source: readFileSync(path.join(root, WIDGET), 'utf8') }), onAsk?.(), answers.shift()),
    check: async () => checks.shift() ?? { passed: true, summary: 'PASSED' },
    execute: async () => runs.shift() ?? mavenPass,
    log: (type, data) => logs.push({ type, ...data }),
  });
  return { result, root, logs, asked };
}

test('aFixedBugKeepsTheTestAndTheFix', async () => {
  const { result, root, asked, logs } = await run();
  assert.equal(result.status, 'fixed', result.detail);
  assert.deepEqual(result.changed.sort(), [NEW_TEST, WIDGET].sort());
  assert.match(asked[0].source, /widget line 1/);
  assert.match(logs.find((l) => l.type === 'diagnosis').text, /WidgetBugTest/);
});

test('aCheckFailingAtTheStartIsShownAndTheRunContinues', async () => {
  const { result, logs } = await run({ checks: [{ passed: false, summary: 'FAILED: type check' }] });
  assert.equal(result.status, 'fixed');
  assert.ok(logs.some((l) => l.type === 'check' && !l.passed));
});

test('sayingNoOrHavingNoTerminalRemovesTheNewTest', async () => {
  for (const answers of [['n'], [undefined]]) {
    const { result, root } = await run({ answers });
    assert.equal(result.status, 'rejected');
    assert.equal(status(root), '');
    assert.equal(existsSync(path.join(root, path.dirname(NEW_TEST), 'WidgetBugTest.java')), false);
  }
});

test('aBugThatCannotBeReproducedRestoresAndReportsTheCause', async () => {
  const write = () => call('write_test', { content: javaTest });
  const { result, root, asked } = await run({ replies: [call('submit_diagnosis', diagnosis), write(), write(), write()], runs: [mavenPass, mavenPass, mavenPass] });
  assert.equal(result.status, 'not-reproduced');
  assert.match(result.detail, /Widget does not check null/);
  assert.equal(asked.length, 0);
  assert.equal(status(root), '');
});

test('feedbackDiagnosesAgainWithoutTheOldTest', async () => {
  const second = { ...diagnosis, test: 'backend/src/test/java/com/acme/SecondBugTest.java' };
  const replies = [call('submit_diagnosis', diagnosis), call('write_test', { content: javaTest }), call('submit_diagnosis', second), call('write_test', { content: javaTest }), call('write_file', { path: WIDGET, content: 'class Widget {}' }), call('run_checks')];
  const { result, root } = await run({ replies, answers: ['look at the other case', 'yes', 'y'], runs: [mavenFail, mavenFail, mavenPass] });
  assert.equal(result.status, 'fixed', result.detail);
  assert.equal(existsSync(path.join(root, NEW_TEST)), false);
});

test('aFailedFixRestoresAndKeepsTheAttempt', async () => {
  const replies = [call('submit_diagnosis', diagnosis), call('write_test', { content: javaTest }), call('write_file', { path: WIDGET, content: 'class Widget {}' }), call('give_up', { reason: 'stuck' })];
  const { result, root } = await run({ replies });
  assert.equal(result.status, 'failed');
  assert.equal(status(root), '');
  assert.ok(result.rejectedAttempt[NEW_TEST]);
});

test('interruptingAtTheQuestionRestores', async () => {
  const signals = new EventEmitter();
  const codes = [];
  const { root } = await run({ signals, exit: (c) => codes.push(c), onAsk: () => signals.emit('SIGINT'), answers: ['n'] });
  assert.deepEqual(codes, [130]);
  assert.equal(status(root), '');
});

test('aLongErrorKeepsTheStartAndEveryCause', () => {
  const long = `first line\n${'  at x.Y(Z.java:1)\n'.repeat(900)}Caused by: java.lang.IllegalStateException: root\n  at com.acme.Widget.go(Widget.java:7)\n`;
  const short = trimError(long);
  assert.ok(short.length <= 6100, String(short.length));
  assert.match(short, /^first line/);
  assert.match(short, /Caused by: java.lang.IllegalStateException: root\n {2}at com.acme.Widget/);
});

test('aMissingOrEmptyOrSecretErrorFileStopsWithUsage', () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const empty = path.join(tmpdir(), `empty-${process.pid}.txt`);
  writeFileSync(empty, '  \n');
  for (const args of [[], ['--error', '/nope/x.txt'], ['--error', empty], ['--error', '.env']]) {
    const out = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(out.status, 2, args.join(' '));
    assert.match(out.stdout, /Usage:/);
  }
});

test('theFinishedFixIsShownAndKeptOnlyWhenApproved', async () => {
  const { result, asked } = await run();
  assert.equal(asked.length, 2);
  assert.match(asked[1].q, /Keep these changes/);
  assert.match(asked[1].q, /-\/\/ widget line 1\n/);
  assert.match(asked[1].q, /\+class Widget \{\}/);
  assert.match(asked[1].q, /WidgetBugTest/);
  assert.equal(asked[1].source, 'class Widget {}\n');
  assert.equal(result.status, 'fixed');
});

test('refusingTheFinishedFixRestoresButSavesIt', async () => {
  for (const last of ['n', undefined]) {
    const { result, root } = await run({ answers: ['y', last] });
    assert.equal(result.status, 'rejected');
    assert.equal(status(root), '');
    assert.ok(result.rejectedAttempt[WIDGET]);
  }
});

test('anUnclearFinalAnswerIsAskedAgain', async () => {
  const { result, asked } = await run({ answers: ['y', 'looks odd', 'y'] });
  assert.equal(asked.length, 3);
  assert.equal(result.status, 'fixed');
});
