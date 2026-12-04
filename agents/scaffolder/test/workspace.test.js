import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createWorkspace, requireCleanGit } from '../src/workspace.js';
import { entry, fakeProject, JAVA, MIG, planOf, put, widgetTest } from './helpers.js';

const WIDGET = `${JAVA}/Widget.java`;
const TEST = 'backend/src/test/java/com/acme/WidgetTest.java';
const NEW = `${JAVA}/deep/er/Gadget.java`;

function setup(...files) {
  const root = fakeProject();
  const ws = createWorkspace(root, planOf(...(files.length ? files : [entry(WIDGET, 'edit'), entry(NEW), entry(TEST, 'edit')])));
  const read = (f) => readFileSync(path.join(root, f), 'utf8');
  return { root, ws, read, exists: (f) => existsSync(path.join(root, f)) };
}

test('writesOnlyPlannedFiles', () => {
  const { ws, exists } = setup();
  assert.match(ws.write(`${JAVA}/Sneaky.java`, 'class Sneaky {}').join(), /not in the approved plan/);
  assert.equal(exists(`${JAVA}/Sneaky.java`), false);
});

test('stripsMarkdownFences', () => {
  const { ws, read } = setup();
  assert.deepEqual(ws.write(WIDGET, '```java\nclass A {}\n```'), []);
  assert.equal(read(WIDGET), 'class A {}\n');
});

test('refusesEmptyContent', () => {
  const { ws } = setup();
  assert.notEqual(ws.write(WIDGET, '   ').length, 0);
  assert.notEqual(ws.write(WIDGET, undefined).length, 0);
});

test('existingTestsCannotLoseTestsOrAssertions', () => {
  const { ws, read } = setup();
  assert.match(ws.write(TEST, widgetTest.replace('@Test void two', 'void two')).join(), /fewer tests/);
  assert.match(ws.write(TEST, widgetTest.replace('assertThat(1).isEqualTo(1);', '')).join(), /fewer assertions/);
  assert.match(ws.write(TEST, widgetTest.replace('@Test void two', '// @Test\n  void two')).join(), /fewer tests/);
  assert.match(ws.write(TEST, widgetTest.replace('@Test void two', '@Disabled @Test void two')).join(), /disab/i);
  assert.equal(read(TEST), widgetTest);
  assert.deepEqual(ws.write(TEST, widgetTest.replace('new Widget("a")', 'new Widget("a", 2)')), []);
});

test('blocksDangerousContent', () => {
  const { ws } = setup(entry(WIDGET, 'edit'), entry(`${MIG}/V3__x.sql`));
  assert.notEqual(ws.write(WIDGET, 'class A { Object o = new ProcessBuilder(); }').length, 0);
  assert.notEqual(ws.write(`${MIG}/V3__x.sql`, "CREATE ALIAS RUN AS 'x';").length, 0);
  assert.deepEqual(ws.write(`${MIG}/V3__x.sql`, 'CREATE TABLE c (id INT);'), []);
});

test('restorePutsEverythingBack', () => {
  const { ws, read, exists } = setup();
  const before = read(WIDGET);
  ws.write(WIDGET, 'class Changed {}');
  ws.write(WIDGET, 'class ChangedAgain {}');
  ws.write(NEW, 'class Gadget {}');
  assert.deepEqual(ws.changed().sort(), [WIDGET, NEW].sort());
  assert.deepEqual(ws.missing(), [TEST]);
  ws.restore();
  assert.equal(read(WIDGET), before);
  assert.equal(exists(NEW), false);
  assert.equal(exists(`${JAVA}/deep`), false);
  assert.equal(exists(WIDGET), true);
  assert.equal(ws.attempt()[NEW], 'class Gadget {}\n');
});

test('extraFilesObeyTheRules', () => {
  const { ws } = setup(entry(`${MIG}/V3__x.sql`));
  assert.notEqual(ws.addFile(entry('backend/pom.xml', 'edit')).length, 0);
  assert.deepEqual(ws.addFile(entry(WIDGET, 'edit')), []);
  assert.deepEqual(ws.write(WIDGET, 'class A {}'), []);
  ws.write(`${MIG}/V3__x.sql`, 'CREATE TABLE c (id INT);');
  assert.match(ws.addFile(entry(`${MIG}/V3__again.sql`)).join(), /V4/);
});

test('refusesADirtyProject', () => {
  const root = fakeProject();
  const git = (...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: root });
  assert.throws(() => requireCleanGit(root), /git/i);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x');
  assert.doesNotThrow(() => requireCleanGit(root));
  put(root, 'frontend/src/new.ts', 'x');
  assert.throws(() => requireCleanGit(root), /uncommitted/);
});
