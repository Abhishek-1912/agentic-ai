// Found in the first live run: the model planned without reading anything and forgot a caller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { formatPlan } from '../src/approval.js';
import { unlistedCallers } from '../src/callers.js';
import { makePlan } from '../src/planner.js';
import { call, entry, fakeProject, JAVA, planOf } from './helpers.js';

const WIDGET = `${JAVA}/Widget.java`;
const TEST = 'backend/src/test/java/com/acme/WidgetTest.java';
const edit = planOf(entry(WIDGET, 'edit'));
const both = planOf(entry(WIDGET, 'edit'), entry(TEST, 'edit'));
const read = call('read_file', { path: WIDGET });

function planner(...turns) {
  const seen = [];
  let n = 0;
  const ai = createAI({ provider: 'mock', mockModel: () => turns[Math.min(n++, turns.length - 1)] });
  const log = (type, data) => type === 'tool' && seen.push(data.result);
  return { seen, run: () => makePlan({ ai, project: fakeProject(), ticket: 't', log }) };
}

test('aPlanThatEditsFilesWithoutReadingAnyIsSentBack', async () => {
  const s = planner(call('submit_plan', both), read, call('submit_plan', both));
  assert.deepEqual(await s.run(), both);
  assert.match(s.seen[0], /read/i);
});

test('findsFilesThatConstructAnEditedClass', () => {
  assert.deepEqual(unlistedCallers(fakeProject(), edit), [{ file: TEST, uses: 'Widget' }]);
  assert.deepEqual(unlistedCallers(fakeProject(), both), []);
});

test('theModelIsToldAboutUnlistedCallersOnce', async () => {
  const s = planner(read, call('submit_plan', edit), call('submit_plan', edit));
  assert.deepEqual(await s.run(), edit);
  assert.match(s.seen[1], /WidgetTest\.java/);
  assert.equal(s.seen.length, 2); // the read and one rejection; the accepted plan is not a tool result
});

test('theUserSeesUnlistedCallersBeforeApproving', () => {
  assert.match(formatPlan(edit, unlistedCallers(fakeProject(), edit)), /CHECK[\s\S]*WidgetTest\.java[\s\S]*Widget/);
  assert.doesNotMatch(formatPlan(edit), /CHECK/);
});
