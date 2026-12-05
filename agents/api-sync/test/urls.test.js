import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkFrontend } from '../src/check.js';
import { readApi } from '../src/snapshot.js';
import { clientCalls, unmatched } from '../src/urls.js';
import { CLIENT, controller, CONTROLLER, fakeProject, put, SAMPLE } from './helpers.js';

test('theSampleClientMatchesTheSampleControllers', () => {
  const found = clientCalls(readFileSync(path.join(SAMPLE, 'frontend/src/api/client.ts'), 'utf8'));
  assert.deepEqual(found.unchecked, []);
  assert.equal(found.calls.length, 6);
  assert.deepEqual(unmatched(found.calls, readApi(SAMPLE).endpoints), []);
});

const endpoints = [{ method: 'GET', path: '/api/things' }, { method: 'GET', path: '/api/things/{id}/quote' }];

test('aMovedUrlAndAWrongVerbAreFound', () => {
  const source = "const a = () => request<A>('/api/categories');\nconst b = () => request<A>('/api/things', { method: 'POST' });\nconst c = (id: number) => request<A>(`/api/things/${id}/quote?quantity=${id}`);\n";
  const problems = unmatched(clientCalls(source).calls, endpoints);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /:1 GET \/api\/categories/);
  assert.match(problems[1], /:2 POST \/api\/things/);
});

test('aUrlThatIsNotALiteralIsUnchecked', () => {
  const source = 'async function request<T>(url: string) {\n  return fetch(url);\n}\nexport const a = (url: string) => request<A>(url);\n';
  assert.deepEqual(clientCalls(source), { calls: [], unchecked: [4] });
});

const green = { exitCode: 0, output: 'Tests  1 passed (1)\n' };

test('typeErrorFilesAreReported', async () => {
  const root = fakeProject();
  const execute = async () => ({ exitCode: 2, output: 'src/components/Card.tsx(4,20): error TS2339: x\n' });
  const result = await checkFrontend({ project: root, endpoints: readApi(root).endpoints, execute });
  assert.equal(result.passed, false);
  assert.deepEqual(result.files, ['frontend/src/components/Card.tsx']);
  assert.match(result.summary, /type check[\s\S]*TS2339/);
});

test('greenCommandsWithAStaleUrlStillFail', async () => {
  const root = fakeProject();
  put(root, CONTROLLER, controller('/api/things'));
  const result = await checkFrontend({ project: root, endpoints: readApi(root).endpoints, execute: async () => green });
  assert.equal(result.passed, false);
  assert.deepEqual(result.files, [CLIENT]);
  assert.match(result.summary, /\/api\/items/);
});

test('theBackendIsNeverRunAndTheTypeCheckComesFirst', async () => {
  const root = fakeProject();
  const commands = [];
  const result = await checkFrontend({ project: root, endpoints: readApi(root).endpoints, execute: async (c) => (commands.push(c), green) });
  assert.equal(result.passed, true);
  assert.equal(commands.length, 3);
  assert.ok(commands.every((c) => c.file !== 'mvn'));
  assert.match(commands[0].args[0], /tsc/);
});
