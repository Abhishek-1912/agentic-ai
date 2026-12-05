import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addedEscapes } from './escapes.js';
import { verify } from './verify.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('theWorkflowRunsEveryCheckWithoutSecretsOrWritePermission', () => {
  const yml = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  for (const job of ['agents', 'backend', 'frontend']) assert.match(yml, new RegExp(`^  ${job}:$`, 'm'));
  assert.match(yml, /^ {2}push:/m);
  assert.match(yml, /^ {2}pull_request:/m);
  assert.match(yml, /^permissions:\n {2}contents: read$/m);
  assert.doesNotMatch(yml, /secrets\.|pull_request_target/);
});

test('onlyNewEscapesAreReported', () => {
  assert.equal(addedEscapes('a', 'x as any').length, 1);
  assert.deepEqual(addedEscapes('x as any', 'y as any'), []);
});

test('theBuildCheckWritesOutsideTheProject', async () => {
  const commands = [];
  await verify({ project: root, execute: async (c) => (commands.push(c), { exitCode: 0, output: '' }) });
  const build = commands.at(-1).args;
  const out = build[build.indexOf('--outDir') + 1];
  assert.ok(build.includes('--outDir') && path.isAbsolute(out) && !out.startsWith(root), build.join(' '));
});
