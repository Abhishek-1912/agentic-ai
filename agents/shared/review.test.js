import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { approveChanges, describeChanges } from './review.js';

function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'review-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  writeFileSync(path.join(root, 'old.ts'), 'before\n');
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 's');
  writeFileSync(path.join(root, 'old.ts'), 'after\n');
  writeFileSync(path.join(root, 'new.ts'), 'fresh line\n');
  return root;
}

test('editedFilesShowADiffAndNewFilesTheirContent', () => {
  const shown = describeChanges(repo(), ['old.ts', 'new.ts']);
  assert.match(shown, /edited {2}old\.ts\n {2}new {5}new\.ts/);
  assert.match(shown, /-before\n\+after/);
  assert.match(shown, /\+fresh line/);
});

test('aLongChangeIsCutAndSaysSo', () => {
  const root = repo();
  writeFileSync(path.join(root, 'new.ts'), 'x\n'.repeat(9000));
  const shown = describeChanges(root, ['new.ts']);
  assert.ok(shown.length < 9000);
  assert.match(shown, /cut off/);
});

test('outsideGitItStillListsTheFiles', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'plain-'));
  writeFileSync(path.join(root, 'a.ts'), 'one\n');
  assert.match(describeChanges(root, ['a.ts']), /\+one/);
});

test('onlyAClearYesKeepsAndAnUnclearAnswerIsAskedAgain', async () => {
  const run = async (answers) => {
    let asked = 0;
    const kept = await approveChanges(async () => (asked++, answers.shift()), 'Keep?');
    return [kept, asked];
  };
  assert.deepEqual(await run(['y']), [true, 1]);
  assert.deepEqual(await run(['n']), [false, 1]);
  assert.deepEqual(await run([undefined]), [false, 1]);
  assert.deepEqual(await run(['hmm', 'yes']), [true, 2]);
  assert.deepEqual(await run(Array(20).fill('hmm')), [false, 6]);
});
