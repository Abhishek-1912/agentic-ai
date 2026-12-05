import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTrace, snippets } from '../src/trace.js';
import { fakeProject, put, REACT, WIDGET } from './helpers.js';

const spring = `jakarta.servlet.ServletException: Request processing failed: java.lang.IllegalStateException
  at org.springframework.web.servlet.FrameworkServlet.processRequest(FrameworkServlet.java:1022)
Caused by: java.lang.NullPointerException: Cannot invoke "Category.getId()" because "cat" is null
  at com.acme.Widget.toResponse(Widget.java:12)
  at com.acme.Widget$Inner.go(Widget.java:20)
  at com.acme.Widget.toResponse(Widget.java:12)`;

test('aSpringTraceGivesTheRootCauseAndTheProjectLine', () => {
  const trace = readTrace(fakeProject(), spring);
  assert.equal(trace.exception, 'NullPointerException');
  assert.match(trace.message, /because "cat" is null/);
  assert.deepEqual(trace.locations, [{ file: WIDGET, line: 12 }, { file: WIDGET, line: 20 }]);
});

test('aBrowserTraceGivesTheComponentLine', () => {
  const trace = readTrace(fakeProject(), `Uncaught TypeError: Cannot read properties of null (reading 'name')
    at CategoryPage (http://localhost:5199/src/components/Page.tsx?t=1:2:30)`);
  assert.equal(trace.exception, 'TypeError');
  assert.deepEqual(trace.locations, [{ file: REACT, line: 2 }]);
});

test('frameworkFramesMissingFilesAndSecretsAreIgnored', () => {
  const trace = readTrace(fakeProject(), `Error: x
  at a (http://localhost/node_modules/lib/src/components/Page.tsx:1:1)
  at b (src/../../.env.ts:1:1)
  at c (src/components/Missing.tsx:3:1)
  at org.junit.Thing.run(Thing.java:3)`);
  assert.deepEqual(trace.locations, []);
});

test('atMostFiveLocationsAreKept', () => {
  const text = Array.from({ length: 9 }, (_, i) => `  at com.acme.Widget.m(Widget.java:${i + 1})`).join('\n');
  assert.deepEqual(readTrace(fakeProject(), text).locations.map((l) => l.line), [1, 2, 3, 4, 5]);
});

test('snippetsShowNumberedLinesAroundTheError', () => {
  const root = fakeProject();
  const shown = snippets(root, [{ file: WIDGET, line: 12 }], 2);
  assert.match(shown, /> *12 \| \/\/ widget line 12/);
  assert.match(shown, /10 \| /);
  assert.doesNotMatch(shown, /widget line 15/);
  put(root, 'frontend/src/a.ts', 'one\n');
  assert.match(snippets(root, [{ file: 'frontend/src/a.ts', line: 99 }]), /a\.ts/);
});
