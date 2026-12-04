import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { formatPlan, parseAnswer } from '../src/approval.js';
import { buildFiles } from '../src/builder.js';
import { createWorkspace } from '../src/workspace.js';
import { makePlan } from '../src/planner.js';
import { call, entry, fakeProject, JAVA, MIG, planOf } from './helpers.js';

const log = () => {};
/** A fake model: each turn is the next item (the last one repeats). Records what it was sent. */
export function fakeAI(...turns) {
  const requests = [];
  const ai = createAI({
    provider: 'mock',
    mockModel: (request) => {
      requests.push(structuredClone({ system: request.system, messages: request.messages }));
      const next = turns[Math.min(requests.length - 1, turns.length - 1)];
      if (next instanceof Error) throw next;
      return next;
    },
  });
  ai.requests = requests;
  return ai;
}

const good = planOf(entry(`${JAVA}/Category.java`));
const bad = planOf(entry(`${MIG}/V1__a.sql`, 'edit'));

test('returnsAValidPlan', async () => {
  const ai = fakeAI(call('submit_plan', good));
  const plan = await makePlan({ ai, project: fakeProject(), ticket: 'add categories', log });
  assert.deepEqual(plan, good);
  assert.match(ai.requests[0].messages[0].content, /add categories/);
});

test('sendsRuleProblemsBackToTheModel', async () => {
  const ai = fakeAI(call('read_file', { path: `${JAVA}/Widget.java` }), call('submit_plan', bad), call('submit_plan', good));
  assert.deepEqual(await makePlan({ ai, project: fakeProject(), ticket: 't', log }), good);
  assert.match(ai.requests[2].messages.at(-1).content, /read-only/);
});

test('givesUpAfterMaxTurns', async () => {
  await assert.rejects(makePlan({ ai: fakeAI(call('submit_plan', bad)), project: fakeProject(), ticket: 't', log, maxTurns: 3 }), /plan/i);
});

test('revisionsIncludeThePreviousPlanAndFeedback', async () => {
  const ai = fakeAI(call('submit_plan', good));
  await makePlan({ ai, project: fakeProject(), ticket: 't', log, previous: good, feedback: 'add a description field' });
  assert.match(ai.requests[0].messages[0].content, /add a description field/);
  assert.match(ai.requests[0].messages[0].content, /Category\.java/);
});

test('parsesAnswers', () => {
  for (const yes of ['y', 'YES', ' y ']) assert.equal(parseAnswer(yes).decision, 'yes');
  for (const no of ['', 'n', 'No', undefined]) assert.equal(parseAnswer(no).decision, 'no');
  assert.deepEqual(parseAnswer('add a description field'), { decision: 'revise', feedback: 'add a description field' });
});

test('formatsAPlanForReview', () => {
  const text = formatPlan(good);
  assert.match(text, /do it/);
  assert.match(text, /create\s+backend\/src\/main\/java\/com\/acme\/Category\.java/);
});

const CATEGORY = `${JAVA}/Category.java`;
const SERVICE = `${JAVA}/CategoryService.java`;
const two = planOf(entry(CATEGORY), entry(SERVICE, 'create', [CATEGORY]));
const writing = (content) => call('write_file', { content });
function build(plan, ...turns) {
  const project = fakeProject();
  const workspace = createWorkspace(project, plan);
  const ai = fakeAI(...turns);
  return { project, workspace, ai, run: () => buildFiles({ ai, project, ticket: 'add categories', plan, workspace, log }) };
}

test('writesEveryPlannedFileInOrder', async () => {
  const s = build(two, writing('class Category {}'), writing('class CategoryService {}'));
  await s.run();
  assert.deepEqual(s.workspace.changed(), [CATEGORY, SERVICE]);
  assert.deepEqual(s.workspace.missing(), []);
});

test('laterFilesSeeEarlierOnes', async () => {
  const s = build(two, writing('class Category { int marker; }'), writing('class CategoryService {}'));
  await s.run();
  assert.match(s.ai.requests[1].messages[0].content, /int marker/);
  assert.equal(s.ai.requests[1].messages.length, 1);
});

test('editsShowTheCurrentContent', async () => {
  const s = build(planOf(entry(`${JAVA}/Widget.java`, 'edit')), writing('class Widget {}'));
  await s.run();
  assert.match(s.ai.requests[0].messages[0].content, /Widget\(String n\)/);
});

test('retriesWithTheRejectionReason', async () => {
  const s = build(planOf(entry(CATEGORY)), writing('class A { Object p = new ProcessBuilder(); }'), writing('class Category {}'));
  await s.run();
  assert.match(s.ai.requests[1].messages.at(-1).content, /may not run processes/);
});

test('failsAfterThreeBadAttempts', async () => {
  const s = build(planOf(entry(CATEGORY)), { text: 'I would write a class.' });
  await assert.rejects(s.run(), /Category\.java/);
  assert.equal(s.ai.requests.length, 3);
});
