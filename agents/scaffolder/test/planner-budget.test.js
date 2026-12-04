// Found in the second live run: plans written as plain text piled up until the request was too large.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { compact, estimateTokens } from '../../shared/history.js';
import { createChat } from '../src/chat.js';
import { makePlan } from '../src/planner.js';
import { entry, fakeProject, JAVA, planOf } from './helpers.js';

const big = (n) => 'x'.repeat(n);
const plan = planOf(entry(`${JAVA}/Category.java`));

test('oldRepliesAndOldPlansAreTrimmedButTheLatestPlanIsKept', () => {
  const submit = (id, summary) => ({ role: 'assistant', content: '', toolCalls: [{ id, name: 'submit_plan', args: { summary, files: [] } }] });
  const messages = [
    { role: 'user', content: 'TASK' },
    { role: 'assistant', content: big(8000), toolCalls: [] },
    submit('1', big(8000)),
    { role: 'tool', toolCallId: '1', name: 'submit_plan', content: 'rejected' },
    submit('2', 'LATEST'),
    { role: 'tool', toolCallId: '2', name: 'submit_plan', content: 'rejected' },
    { role: 'assistant', content: big(8000), toolCalls: [] },
    { role: 'user', content: 'call a tool' },
  ];
  const small = compact(messages, 800);
  assert.ok(estimateTokens(small) <= 800, String(estimateTokens(small)));
  assert.equal(small[4].toolCalls[0].args.summary, 'LATEST');
  assert.equal(small[0].content, 'TASK');
});

test('theBudgetLeavesRoomForInstructionsAndTools', async () => {
  let size;
  const ai = createAI({ provider: 'mock', mockModel: (r) => ((size = estimateTokens([r.system, r.tools, r.messages])), {}) });
  ai.maxInputTokens = 3000;
  const messages = [{ role: 'user', content: 'T' }, { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'read_file', args: {} }] }, { role: 'tool', toolCallId: '1', name: 'read_file', content: big(40000) }];
  await createChat(ai, () => {})({ system: big(4000), messages, tools: [] });
  assert.ok(size <= 3050, String(size));
});

test('aPlanWrittenAsTextIsStillAccepted', async () => {
  const ai = createAI({ provider: 'mock', mockModel: () => ({ text: `Here it is:\n\`\`\`json\n${JSON.stringify(plan)}\n\`\`\`` }) });
  assert.deepEqual(await makePlan({ ai, project: fakeProject(), ticket: 't', log: () => {}, maxTurns: 1 }), plan);
});

test('aBrokenPlanWrittenAsTextGetsTheReasons', async () => {
  const requests = [];
  const ai = createAI({ provider: 'mock', mockModel: (r) => (requests.push(structuredClone(r.messages)), { text: JSON.stringify(planOf(entry('backend/pom.xml', 'edit'))) }) });
  await assert.rejects(makePlan({ ai, project: fakeProject(), ticket: 't', log: () => {}, maxTurns: 2 }), /No valid plan/);
  assert.match(requests[1].map((m) => m.content).join(), /pom\.xml/);
});
