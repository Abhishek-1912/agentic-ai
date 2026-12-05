import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BadModelOutputError, createAI } from '../../shared/ai.js';
import { runAgent } from '../src/agent.js';
import { compact, estimateTokens } from '../src/history.js';
import { resolveTarget } from '../src/targets.js';
import { fakeProject, goodJavaTest, mavenFail, mavenPass } from './helpers.js';

function setup(turns, runs) {
  const project = fakeProject();
  const target = resolveTarget(project, 'MathService');
  let turn = 0;
  const ai = createAI({
    provider: 'mock',
    mockModel: () => {
      const next = turns[Math.min(turn++, turns.length - 1)];
      if (next instanceof Error) throw next;
      return next(target);
    },
  });
  const commands = [];
  const execute = async (command) => {
    commands.push(command);
    return runs.shift() ?? mavenFail;
  };
  return { project, target, ai, execute, commands, log: () => {}, testFile: path.join(project, target.testPath) };
}

const call = (name, args = {}) => ({ toolCalls: [{ id: `${name}-${Math.random()}`, name, args }] });
const write = (t) => call('write_file', { path: t.testPath, content: goodJavaTest });
const run = () => call('run_tests');

test('loops until the tests pass', async () => {
  const s = setup([write, run, write, run], [mavenFail, mavenPass]);
  const result = await runAgent(s);
  assert.equal(result.status, 'passed');
  assert.equal(result.iterations, 4);
  assert.equal(s.commands.length, 2);
  assert.ok(existsSync(s.testFile));
  assert.ok(result.productionUnchanged);
});

test('stops at the iteration limit and removes the broken test', async () => {
  const s = setup([write, run], [mavenFail]);
  const result = await runAgent({ ...s, maxIterations: 3 });
  assert.equal(result.status, 'max_iterations');
  assert.equal(result.iterations, 3);
  assert.equal(existsSync(s.testFile), false);
  assert.ok(result.rejectedAttempt.includes('MathServiceTest'));
});

test('a failed run restores a test file that existed before', async () => {
  const s = setup([write, run], []);
  const { mkdirSync } = await import('node:fs');
  mkdirSync(path.dirname(s.testFile), { recursive: true });
  writeFileSync(s.testFile, 'human written');
  await runAgent({ ...s, maxIterations: 2 });
  assert.equal(readFileSync(s.testFile, 'utf8'), 'human written');
});

test('trying to edit production code is refused', async () => {
  const hack = (t) => call('write_file', { path: t.sourcePath, content: goodJavaTest });
  const s = setup([hack, () => call('give_up', { reason: 'done' })], []);
  const result = await runAgent(s);
  assert.equal(result.status, 'gave_up');
  assert.ok(result.productionUnchanged);
  assert.match(readFileSync(path.join(s.project, s.target.sourcePath), 'utf8'), /class MathService \{\}/);
});

test('claiming success without running tests is not success', async () => {
  const s = setup([() => ({ text: 'All tests pass!' })], []);
  const result = await runAgent({ ...s, maxIterations: 2 });
  assert.equal(result.status, 'max_iterations');
});

test('a malformed model reply is retried', async () => {
  const s = setup([new BadModelOutputError('bad tool call'), write, run], [mavenPass]);
  assert.equal((await runAgent(s)).status, 'passed');
});

test('unknown tools and early run_tests give errors the model can read', async () => {
  const seen = [];
  const s = setup([() => call('rm_rf'), run, () => call('give_up', { reason: 'x' })], []);
  await runAgent({ ...s, log: (type, data) => type === 'tool' && seen.push(data.result) });
  assert.match(seen[0], /Unknown tool/);
  assert.match(seen[1], /Write the test file first/);
});

test('history is compacted without losing the task or the latest test file', () => {
  const big = 'x'.repeat(4000);
  const messages = [
    { role: 'user', content: 'TASK' },
    { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'write_file', args: { content: big } }] },
    { role: 'tool', toolCallId: '1', name: 'run_tests', content: big },
    { role: 'assistant', content: '', toolCalls: [{ id: '2', name: 'write_file', args: { content: 'LATEST' } }] },
    { role: 'tool', toolCallId: '2', name: 'write_file', content: 'ok' },
  ];
  const small = compact(messages, 400);
  assert.ok(estimateTokens(small) <= 400);
  assert.equal(small[0].content, 'TASK');
  assert.equal(small[3].toolCalls[0].args.content, 'LATEST');
  assert.equal(small.length, messages.length);
  assert.equal(messages[2].content, big, 'the original history is not modified');
});

test('a green test file is shown and kept only when approved', async () => {
  const asked = [];
  const kept = setup([write, run], [mavenPass]);
  const yes = await runAgent({ ...kept, ask: async (q) => (asked.push(q), 'y') });
  assert.equal(yes.status, 'passed');
  assert.match(asked[0], /Keep these changes/);
  assert.match(asked[0], /\+class MathServiceTest/);
  assert.ok(existsSync(kept.testFile));

  const dropped = setup([write, run], [mavenPass]);
  const no = await runAgent({ ...dropped, ask: async () => 'n' });
  assert.equal(no.status, 'rejected');
  assert.equal(existsSync(dropped.testFile), false);
  assert.ok(no.rejectedAttempt.includes('MathServiceTest'));
});

test('Ctrl+C at the review question removes the unapproved test', async () => {
  const s = setup([write, run], [mavenPass]);
  const signals = new EventEmitter();
  const codes = [];
  let there;
  await runAgent({ ...s, signals, exit: (code) => (codes.push(code), (there = existsSync(s.testFile))), ask: async () => (signals.emit('SIGINT'), 'n') });
  assert.deepEqual(codes, [130]);
  assert.equal(there, false);
  assert.equal(signals.listenerCount('SIGINT'), 0);
});
