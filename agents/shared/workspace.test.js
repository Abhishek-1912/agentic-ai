import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWorkspace } from './workspace.js';

const rules = { isTestFile: () => false, maxFiles: 5, validateExtra: () => [] };

test('aFrozenFileCannotBeWrittenAgain', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ws-'));
  writeFileSync(path.join(root, 'a.ts'), 'old\n');
  const workspace = createWorkspace(root, { files: [{ path: 'a.ts' }] }, rules);
  assert.deepEqual(workspace.write('a.ts', 'new'), []);
  workspace.freeze('a.ts');
  const problems = workspace.write('a.ts', 'newer');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /frozen/);
  assert.equal(readFileSync(path.join(root, 'a.ts'), 'utf8'), 'new\n');
  workspace.restore();
  assert.equal(readFileSync(path.join(root, 'a.ts'), 'utf8'), 'old\n');
});
