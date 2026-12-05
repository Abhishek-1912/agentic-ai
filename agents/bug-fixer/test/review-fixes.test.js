// Found by the final review of the branch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { forbiddenPatterns } from '../../shared/content.js';
import { estimateTokens } from '../../shared/history.js';
import { fixBug } from '../src/fix.js';
import { judge, reproduce } from '../src/reproduce.js';
import { testTarget } from '../src/rules.js';
import { runBugFix } from '../src/run.js';
import { workspaceFor } from '../src/workspace.js';
import { call, diagnosis, fakeProject, javaTest, mavenFail, NEW_TEST, put, REACT_TEST, SRC, WIDGET } from './helpers.js';

const java = testTarget(NEW_TEST);
const react = testTarget(REACT_TEST);
const npe = { exception: 'NullPointerException', message: '', locations: [] };
const typeError = { exception: 'TypeError', message: '', locations: [] };

test('aTestNamedAfterTheErrorDoesNotCountAsReproducing', () => {
  const surefire = `2026 DEBUG startup mentioned NullPointerException
[ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 0.1 s <<< FAILURE! -- in com.acme.WidgetBugTest
[ERROR] com.acme.WidgetBugTest.listingDoesNotThrowNullPointerException -- Time elapsed: 0.1 s <<< FAILURE!
org.opentest4j.AssertionFailedError: 

expected: 3
 but was: 2
\tat com.acme.WidgetBugTest.listingDoesNotThrowNullPointerException(WidgetBugTest.java:5)

[INFO] Results:
[ERROR] Failures: 
[ERROR]   WidgetBugTest.listingDoesNotThrowNullPointerException:5 
[ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0
`;
  assert.equal(judge(java, { exitCode: 1, output: surefire }, npe).reproduced, false);
  const vitest = ` × does not throw a TypeError 3ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
 FAIL  src/__tests__/PageBug.test.tsx > does not throw a TypeError
AssertionError: expected 2 to be 3 // Object.is equality
     4| it('does not throw a TypeError', () => expect(1 + 1).toBe(3));
      Tests  1 failed (1)
`;
  assert.equal(judge(react, { exitCode: 1, output: vitest }, typeError).reproduced, false);
});

test('realFailuresWithTheExceptionStillCount', () => {
  assert.equal(judge(java, mavenFail, npe).reproduced, true);
  const wrapped = mavenFail.output.replace('java.lang.NullPointerException: boom', 'jakarta.servlet.ServletException: Request processing failed: java.lang.NullPointerException: boom');
  assert.equal(judge(java, { exitCode: 1, output: wrapped }, npe).reproduced, true);
  const vitest = `⎯⎯ Failed Tests 1 ⎯⎯\n FAIL  src/__tests__/PageBug.test.tsx > shows\nTypeError: Cannot read properties of null (reading 'name')\n      Tests  1 failed (1)\n`;
  assert.equal(judge(react, { exitCode: 1, output: vitest }, typeError).reproduced, true);
});

const LIMIT = 4500;
const filler = (n) => Array.from({ length: n }, (_, i) => `  // filler line ${i} ${'x'.repeat(40)}`).join('\n');
const longError = `java.lang.NullPointerException: boom\n${'  at org.framework.Thing.run(Thing.java:1)\n'.repeat(130)}`;
const BIG = [WIDGET, `${SRC}/Other.java`, `${SRC}/Third.java`];

function bigProject() {
  const root = fakeProject();
  for (const file of BIG) put(root, file, `class Big {\n${filler(200)}\n  void theBuggyMethod() {}\n${filler(20)}\n}\n`);
  return root;
}

function budgetAI(replies, sizes, firsts) {
  const ai = createAI({ provider: 'mock', mockModel: (r) => (sizes.push(estimateTokens([r.system, r.tools, r.messages])), firsts.push(r.messages[0].content), replies.shift() ?? {}) });
  ai.maxInputTokens = LIMIT;
  return ai;
}

const atBug = { exception: 'NullPointerException', message: '', locations: [{ file: WIDGET, line: 202 }] };

test('reproducingFitsTheLimitAndStillShowsTheBuggyLine', async () => {
  const sizes = [];
  const firsts = [];
  const root = bigProject();
  const d = { ...diagnosis, files: BIG };
  const bigTest = javaTest.replace('class WidgetBugTest {', `class WidgetBugTest {\n${filler(50)}`);
  const ai = budgetAI([call('write_test', { content: bigTest }), call('write_test', { content: bigTest }), call('write_test', { content: bigTest })], sizes, firsts);
  const passes = { exitCode: 0, output: '[INFO] Results:\n[INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0\n' };
  await reproduce({ ai, project: root, error: longError, trace: atBug, diagnosis: d, workspace: workspaceFor(root, NEW_TEST), execute: async () => passes, log: () => {} });
  assert.equal(sizes.length, 3);
  assert.ok(Math.max(...sizes) <= LIMIT, String(sizes));
  assert.match(firsts[0], /theBuggyMethod/);
});

test('fixingFitsTheLimitAcrossWritesAndShowsASmallFileWhole', async () => {
  const sizes = [];
  const firsts = [];
  const root = fakeProject();
  const medium = `class Widget {\n${filler(85)}\n  void lastMethod() {}\n}\n`;
  put(root, WIDGET, medium);
  const workspace = workspaceFor(root, NEW_TEST);
  workspace.write(NEW_TEST, javaTest);
  workspace.freeze(NEW_TEST);
  workspace.addFile({ path: WIDGET, action: 'edit' });
  const write = () => call('write_file', { path: WIDGET, content: medium });
  const ai = budgetAI([write(), call('run_checks'), write(), call('run_checks')], sizes, firsts);
  const red = { passed: false, summary: `FAILED ${'y'.repeat(2000)}` };
  await fixBug({ ai, project: root, error: longError, trace: atBug, diagnosis, failure: 'z'.repeat(1800), workspace, runTest: async () => red, runChecks: async () => red, approveFile: async () => false, log: () => {}, maxTurns: 4 });
  assert.equal(sizes.length, 4);
  assert.ok(Math.max(...sizes) <= LIMIT, String(sizes));
  assert.match(firsts[0], /lastMethod/);
  assert.doesNotMatch(firsts[0], /…lines omitted…/);
  assert.doesNotMatch(firsts[1], /lastMethod/);
});

test('aProjectFrameDeepInALongTraceIsStillFound', async () => {
  const root = fakeProject({ git: true });
  const frames = '  at org.hibernate.Thing.run(Thing.java:1)\n'.repeat(200);
  const error = `x.WrapperException: no\n${frames}Caused by: java.lang.NullPointerException: boom\n${'  at org.hibernate.Thing.run(Thing.java:1)\n'.repeat(6)}  at com.acme.Widget.go(Widget.java:12)\n`;
  let first;
  const ai = createAI({ provider: 'mock', mockModel: (r) => ((first ??= r.messages[0].content), {}) });
  await runBugFix({ ai, project: root, error, ask: async () => 'n', check: async () => ({ passed: true, summary: 'ok' }), execute: async () => mavenFail, log: () => {} });
  assert.match(first, /> *12 \| \/\/ widget line 12/);
});

test('moreWaysToReadFilesOrReachOutAreBlocked', () => {
  const blocked = (kind, code) => forbiddenPatterns(kind, code).length > 0;
  assert.ok(blocked('java', 'import java.io.*;'));
  assert.ok(blocked('java', 'new java.io.FileReader(path)'));
  assert.ok(blocked('java', 'new FileInputStream("../.env")'));
  assert.ok(blocked('react', "await fetch('https://example.test/x')"));
  assert.ok(!blocked('react', "await fetch('/api/products')"));
  assert.ok(!blocked('java', 'import java.io.Serializable;'));
});
