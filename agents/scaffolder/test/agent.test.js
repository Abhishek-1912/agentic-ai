import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { formatPlan, parseAnswer } from '../src/approval.js';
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
