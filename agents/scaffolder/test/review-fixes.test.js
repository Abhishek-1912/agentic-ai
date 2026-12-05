// Regression tests for the findings of the whole-branch review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ContextTooLargeError, createAI } from '../../shared/ai.js';
import { compact, estimateTokens } from '../../shared/history.js';
import { interruptFromPrompt } from '../src/approval.js';
import { buildFiles } from '../src/builder.js';
import { createChat } from '../src/chat.js';
import { validatePlan } from '../src/plan-rules.js';
import { runScaffold } from '../src/run.js';
import { createWorkspace } from '../src/workspace.js';
import { call, entry, fakeProject, JAVA, MIG, planOf, put, widgetTest } from './helpers.js';

const log = () => {};
const WIDGET = `${JAVA}/Widget.java`;
const TEST = 'backend/src/test/java/com/acme/WidgetTest.java';
const SQL = `${MIG}/V3__x.sql`;

test('migrationsThatRunCodeOrTouchFilesAreRefusedHoweverTheyAreSpelled', () => {
  const ws = createWorkspace(fakeProject(), planOf(entry(SQL)));
  for (const bad of [
    'CREATE/**/ALIAS X AS $$ void x() {} $$;',
    "CREATE -- c\n ALIAS X FOR 'a.b';",
    "SCRIPT NODATA TO 'x';",
    "SCRIPT SIMPLE TO 'x';",
    "BACKUP TO 'x.zip';",
    "EXECUTE IMMEDIATE 'CREATE ALI' || 'AS X';",
    "RUNSCRIPT FROM 'x';",
    "SELECT FILE_READ('/etc/passwd');",
  ]) assert.notEqual(ws.write(SQL, bad).length, 0, bad);
  assert.deepEqual(ws.write(SQL, 'CREATE TABLE category (id BIGINT AUTO_INCREMENT PRIMARY KEY, description VARCHAR(10));\nALTER TABLE a ADD COLUMN category_id BIGINT;'), []);
});

test('pathsDifferingOnlyInCaseAreRefused', () => {
  const root = fakeProject();
  assert.match(validatePlan(root, planOf(entry('frontend/src/Foo.ts'), entry('frontend/src/foo.ts'))).join(), /twice/);
  const ws = createWorkspace(root, planOf(entry('frontend/src/Foo.ts')));
  assert.notEqual(ws.addFile(entry('frontend/src/foo.ts')).length, 0);
});

test('compactionAlsoShortensTheNewestResultsWhenItMust', () => {
  const messages = [
    { role: 'user', content: 'TASK' },
    { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'read_file', args: {} }] },
    { role: 'tool', toolCallId: '1', name: 'read_file', content: 'x'.repeat(30000) },
  ];
  const small = compact(messages, 1500);
  assert.ok(estimateTokens(small) <= 1500, String(estimateTokens(small)));
  assert.match(small[2].content, /^xxx/);
  assert.equal(small[0].content, 'TASK');
});

test('aTooLargeRequestThatCannotShrinkIsReportedAtOnce', async () => {
  let calls = 0;
  const ai = createAI({ provider: 'mock', mockModel: () => { calls++; throw new ContextTooLargeError('big'); } });
  ai.maxInputTokens = 4500;
  const turn = createChat(ai, log);
  await assert.rejects(turn({ system: '', messages: [{ role: 'user', content: 'x' }], tools: [] }), ContextTooLargeError);
  assert.equal(calls, 1);
});

function builderWith(reads, mockModel, budget = 4500) {
  const project = fakeProject({ [`${JAVA}/Big1.java`]: 'a'.repeat(6000), [`${JAVA}/Big2.java`]: 'b'.repeat(6000), [`${JAVA}/Big3.java`]: 'c'.repeat(6000) });
  const plan = planOf(entry(`${JAVA}/New.java`, 'create', reads.map((r) => `${JAVA}/${r}.java`)));
  const ai = createAI({ provider: 'mock', mockModel });
  ai.maxInputTokens = budget;
  return () => buildFiles({ ai, project, ticket: 't', plan, workspace: createWorkspace(project, plan), log });
}

test('builderTrimsExamplesToFitTheBudget', async () => {
  const sizes = [];
  await builderWith(['Big1', 'Big2', 'Big3'], ({ messages }) => (sizes.push(estimateTokens(messages)), call('write_file', { content: 'class New {}' })), 2500)();
  assert.ok(sizes[0] <= 2500, String(sizes[0]));
});

test('builderDropsExamplesWhenTheProviderStillSaysTooLarge', async () => {
  await builderWith(['Big1', 'Big2', 'Big3'], ({ messages }) => {
    if (messages[0].content.includes('Example and related files')) throw new ContextTooLargeError('big');
    return call('write_file', { content: 'class New {}' });
  })();
});

test('ctrlCAtAQuestionAlwaysDoesSomething', () => {
  const exits = [];
  const signals = new EventEmitter();
  interruptFromPrompt(signals, (code) => exits.push(code));
  assert.deepEqual(exits, [130]);
  let restored = 0;
  signals.on('SIGINT', () => restored++);
  interruptFromPrompt(signals, (code) => exits.push(code));
  assert.equal(restored, 1);
  assert.deepEqual(exits, [130]);
});

for (const [signal, code] of [['SIGTERM', 143], ['SIGHUP', 129]]) {
  test(`${signal}RestoresTheProject`, async () => {
    const project = fakeProject();
    const created = path.join(project, `${JAVA}/Category.java`);
    const signals = new EventEmitter();
    const seen = [];
    let checks = 0;
    const ai = createAI({ provider: 'mock', mockModel: ({ tools }) => (tools.some((t) => t.name === 'submit_plan') ? call('submit_plan', planOf(entry(`${JAVA}/Category.java`))) : call('write_file', { content: 'class Category {}' })) });
    await runScaffold({
      ai, project, ticket: 't', log, signals, requireClean: () => {}, ask: async () => 'y',
      exit: (c) => seen.push([c, existsSync(created)]),
      check: async () => { if (checks++) signals.emit(signal); return { passed: true, summary: 'ok' }; },
    });
    assert.deepEqual(seen, [[code, false]]);
    assert.equal(signals.listenerCount(signal), 0);
  });
}

test('conditionallyEnabledTestsCountAsDisabled', () => {
  const ws = createWorkspace(fakeProject(), planOf(entry(TEST, 'edit')));
  for (const annotation of ['@EnabledOnOs(OS.AIX)', '@EnabledIf("false")']) {
    assert.match(ws.write(TEST, widgetTest.replace('class WidgetTest', `${annotation}\nclass WidgetTest`)).join(), /disab/i);
  }
});

test('aNewDangerousCallIsCaughtEvenIfTheFileAlreadyHadAnother', () => {
  const project = fakeProject();
  put(project, WIDGET, 'class Widget { Object a = Runtime.getRuntime(); }\n');
  const ws = createWorkspace(project, planOf(entry(WIDGET, 'edit')));
  assert.notEqual(ws.write(WIDGET, 'class Widget { Object a = Runtime.getRuntime(); Object b = new ProcessBuilder(); }').length, 0);
  assert.deepEqual(ws.write(WIDGET, 'class Widget { Object a = Runtime.getRuntime(); int c; }'), []);
});

test('moreFencedRepliesAreUnwrapped', () => {
  const project = fakeProject();
  const file = `${JAVA}/Widget.java`;
  const ws = createWorkspace(project, planOf(entry(file, 'edit')));
  for (const reply of ['```java\r\nclass A {}\r\n```', '``` java\nclass A {}\n```', 'Here is the file:\n```java\nclass A {}\n```']) {
    assert.deepEqual(ws.write(file, reply), []);
    assert.equal(ws.attempt()[file], 'class A {}\n', JSON.stringify(reply));
  }
  const withFenceInside = 'class A {\n  String doc = """\n```\nx\n```\n""";\n}\n';
  ws.write(file, withFenceInside);
  assert.equal(ws.attempt()[file], withFenceInside);
});
