import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findRun } from '../src/github.js';

const view = (conclusion, status = 'completed') => ({
  databaseId: 42, headSha: 'abc', status, conclusion,
  jobs: [
    { name: 'backend', conclusion, steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'Tests', conclusion }] },
    { name: 'agents', conclusion: 'success', steps: [] },
  ],
});

function gh(run, asked = []) {
  return async (args) => {
    asked.push(args.join(' '));
    if (args[1] === 'list') return { exitCode: 0, output: JSON.stringify(run ? [{ databaseId: 42 }] : []) };
    if (args.includes('--log-failed')) return { exitCode: 0, output: 'backend\tTests\t2026-12-05T10:00:00Z [ERROR] x' };
    return { exitCode: 0, output: JSON.stringify(run) };
  };
}

test('theFailedJobAndStepComeBack', async () => {
  const asked = [];
  const run = await findRun({ branch: 'main', execute: gh(view('failure'), asked) });
  assert.deepEqual([run.id, run.sha, run.status], ['42', 'abc', 'failed']);
  assert.deepEqual(run.failed, [{ job: 'backend', step: 'Tests' }]);
  assert.match(run.log, /ERROR/);
  assert.ok(asked.every((a) => /^run (list|view) /.test(a)), asked.join(';'));
  assert.match(asked[0], /--branch main --workflow ci\.yml/);
});

test('aPassedOrRunningRunHasNoLog', async () => {
  assert.equal((await findRun({ branch: 'main', execute: gh(view('success')) })).status, 'passed');
  const running = await findRun({ runId: '42', execute: gh(view('', 'in_progress')) });
  assert.deepEqual([running.status, running.log], ['running', '']);
});

test('problemsWithGhAreExplained', async () => {
  await assert.rejects(findRun({ branch: 'main', execute: async () => ({ exitCode: 127, output: '' }) }), /gh is not installed or not logged in/);
  await assert.rejects(findRun({ branch: 'dev', execute: gh(null) }), /No CI run was found for branch dev/);
  await assert.rejects(findRun({ runId: '1; rm', execute: gh(view('failure')) }), /number/);
  await assert.rejects(findRun({ runId: '9', execute: async () => ({ exitCode: 1, output: 'HTTP 404' }) }), /HTTP 404/);
});
