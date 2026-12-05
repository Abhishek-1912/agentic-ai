import { test } from 'node:test';
import assert from 'node:assert/strict';
import { excerpt, readLog, redact } from '../src/logs.js';

const LOG = [
  '﻿backend\tUNKNOWN STEP\t2026-12-05T10:00:00.1234567Z [INFO] Building',
  'backend\tUNKNOWN STEP\t2026-12-05T10:00:01.0000000Z \u001b[31m[ERROR]\u001b[0m cannot find symbol',
  'frontend\tType check\t2026-12-05T10:00:02.0000000Z src/a.ts(1,1): error TS2339: x',
].join('\r\n');

test('aRealGhLogBecomesJobsWithCleanLines', () => {
  const { jobs } = readLog(LOG);
  assert.deepEqual(jobs.map((j) => j.name), ['backend', 'frontend']);
  assert.deepEqual(jobs[0].lines, ['[INFO] Building', '[ERROR] cannot find symbol']);
  assert.deepEqual(jobs[1].steps, ['Type check']);
});

test('plainTextIsOneUnknownJob', () => {
  assert.deepEqual(readLog('one\ntwo\n').jobs.map((j) => [j.name, j.lines]), [['unknown', ['one', 'two']]]);
});

test('thingsThatLookLikeKeysAreRemoved', () => {
  const secrets = ['gsk_abc123DEF456', 'sk-ant-abc123456789', 'ghp_abc123DEF456', 'github_pat_11ABC_def', 'AKIAABCDEFGHIJKLMNOP', 'org_01abcDEF', 'someone@example.com', 'GROQ_API_KEY=zzz999', 'password: hunter22', 'token="abc999"'];
  for (const secret of secrets) {
    const clean = redact(`before ${secret} after`);
    assert.doesNotMatch(clean, /abc123|abc999|zzz999|hunter22|ABCDEFGH|01abcDEF|someone@|11ABC/, secret);
    assert.match(clean, /\[removed\]/, secret);
  }
  for (const harmless of ['public String token()', 'vite@8.4.1 build', 'TokenException: expired']) assert.equal(redact(harmless), harmless);
  assert.doesNotMatch(readLog('backend\tTests\t2026-12-05T10:00:00Z key=zzz999').jobs[0].lines[0], /zzz999/);
});

test('theExcerptKeepsTheErrorInsideTheLimit', () => {
  const lines = Array.from({ length: 500 }, (_, i) => `[INFO] noise ${i}`);
  lines[250] = '[ERROR] A.java:[3,5] cannot find symbol';
  const short = excerpt(lines, 600);
  assert.ok(short.length <= 600, String(short.length));
  assert.match(short, /cannot find symbol/);
  assert.match(short, /noise 499/);
  const many = excerpt(Array.from({ length: 200 }, (_, i) => `[ERROR] number ${i}`), 500);
  assert.ok(many.length <= 500);
  assert.match(many, /number 0\n/);
});
