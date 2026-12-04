import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadModelOutputError, ContextTooLargeError, createAI } from '../../shared/ai.js';

const response = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const tools = [{ name: 'run_tests', description: 'run', parameters: { type: 'object', properties: {} } }];
const history = [
  { role: 'user', content: 'go' },
  { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'run_tests', args: {} }, { id: 'b', name: 'run_tests', args: {} }] },
  { role: 'tool', toolCallId: 'a', name: 'run_tests', content: 'one' },
  { role: 'tool', toolCallId: 'b', name: 'run_tests', content: 'two' },
];

function ai(provider, responses) {
  const sent = [];
  const waits = [];
  const client = createAI({
    provider,
    env: { GROQ_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' },
    fetchFn: async (url, init) => {
      sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return responses.shift();
    },
    sleep: async () => {},
    onWait: (w) => waits.push(w),
  });
  return { client, sent, waits };
}

test('groq: sends tools and reads tool calls back', async () => {
  const { client, sent } = ai('groq', [
    response(200, { choices: [{ message: { tool_calls: [{ id: 'c1', function: { name: 'run_tests', arguments: '{"x":1}' } }] } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }),
  ]);
  const r = await client.chat({ system: 'sys', messages: history, tools });
  assert.deepEqual(r.toolCalls, [{ id: 'c1', name: 'run_tests', args: { x: 1 } }]);
  assert.deepEqual(r.usage, { input: 5, output: 2 });
  assert.equal(sent[0].body.tools[0].function.name, 'run_tests');
  assert.equal(sent[0].body.messages[2].tool_calls[0].function.arguments, '{}');
  assert.equal(sent[0].body.messages[3].tool_call_id, 'a');
});

test('groq: waits and retries on a rate limit', async () => {
  const { client, waits } = ai('groq', [
    response(429, { error: 'slow down' }, { 'retry-after': '7' }),
    response(200, { choices: [{ message: { content: 'hi' } }] }),
  ]);
  assert.equal((await client.chat({ system: '', messages: history, tools })).text, 'hi');
  assert.deepEqual(waits, [{ status: 429, seconds: 7 }]);
});

test('groq: names the errors the agent can recover from', async () => {
  const big = ai('groq', [response(413, { error: 'too large' })]);
  await assert.rejects(big.client.chat({ system: '', messages: history, tools }), ContextTooLargeError);
  const bad = ai('groq', [response(400, { error: { code: 'tool_use_failed' } })]);
  await assert.rejects(bad.client.chat({ system: '', messages: history, tools }), BadModelOutputError);
});

test('anthropic: groups tool results and replays raw content', async () => {
  const content = [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 't1', name: 'run_tests', input: {} }];
  const { client, sent } = ai('anthropic', [response(200, { stop_reason: 'tool_use', content }), response(200, { stop_reason: 'end_turn', content: [] })]);
  const first = await client.chat({ system: 'sys', messages: history, tools });
  assert.equal(sent[0].body.messages[2].content.length, 2);
  assert.equal(sent[0].body.tools[0].input_schema.type, 'object');
  await client.chat({ system: 'sys', messages: [...history, first.message], tools });
  assert.deepEqual(sent[1].body.messages.at(-1).content, content);
});

test('a missing key gives a helpful error', () => {
  assert.throws(() => createAI({ provider: 'groq', env: {} }), /Missing GROQ_API_KEY/);
});

test('provider error messages do not repeat account ids', async () => {
  const { client } = ai('groq', [response(401, { error: 'bad key in organization `org_01abcXYZ`' })]);
  await assert.rejects(client.chat({ system: '', messages: history, tools }), (e) => !e.message.includes('org_01abcXYZ'));
});
