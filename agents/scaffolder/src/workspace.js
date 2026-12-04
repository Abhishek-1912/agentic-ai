// The only way the scaffolder can write. Rules are applied here, and everything can be undone.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { countAssertions, countTests, forbiddenPattern, skipsTests } from '../../shared/content.js';
import { resolveInside } from '../../shared/paths.js';
import { isTestFile, MAX_FILES, validateExtraEntry } from './plan-rules.js';

export function requireCleanGit(project) {
  let status;
  try {
    status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--', '.'], { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error('The project must be inside a git repository, so changes can be reviewed.');
  }
  if (status.trim()) throw new Error(`The project has uncommitted changes. Commit or stash them first:\n${status.trimEnd()}`);
}

const KINDS = { '.java': 'java', '.ts': 'react', '.tsx': 'react', '.sql': 'sql' };

const stripFences = (text) => text.replace(/^\s*```[\w-]*\n([\s\S]*?)\n?```\s*$/, '$1');

function checkContent(file, content, original) {
  const kind = KINDS[path.posix.extname(file)];
  if (!kind) return [];
  const problems = [];
  const hit = forbiddenPattern(kind, content);
  if (hit && !hit.test(original ?? '')) {
    problems.push(`Code may not run processes, touch files, read environment variables or open network connections (matched ${hit.source}).`);
  }
  if (isTestFile(file)) {
    if (skipsTests(kind, content) && !skipsTests(kind, original ?? '')) problems.push('Skipping, disabling or focusing tests is not allowed.');
    if (original !== null) {
      if (countTests(kind, content) < countTests(kind, original)) problems.push('An existing test file may not end up with fewer tests.');
      if (countAssertions(kind, content) < countAssertions(kind, original)) problems.push('An existing test file may not end up with fewer assertions.');
    }
  }
  return problems;
}

export function createWorkspace(project, plan) {
  const approved = new Map(plan.files.map((f) => [f.path, f]));
  const originals = new Map(); // path -> content before the run, or null if it did not exist
  const written = new Map();
  const createdDirs = new Set();
  const full = (file) => path.join(project, file);
  const current = (file) => (existsSync(full(file)) ? readFileSync(full(file), 'utf8') : null);

  return {
    write(file, content) {
      if (!approved.has(file)) return [`${file} is not in the approved plan. Planned files:\n${[...approved.keys()].join('\n')}`];
      if (typeof content !== 'string' || !content.trim()) return ['The file content is empty. Send the complete file.'];
      let clean = stripFences(content);
      if (!clean.endsWith('\n')) clean += '\n';
      if (resolveInside(project, file).relative !== file) return [`${file} resolves to a different location.`];
      const original = originals.has(file) ? originals.get(file) : current(file);
      const problems = checkContent(file, clean, original);
      if (problems.length) return problems;

      originals.set(file, original);
      for (let dir = path.dirname(full(file)); !existsSync(dir); dir = path.dirname(dir)) createdDirs.add(dir);
      mkdirSync(path.dirname(full(file)), { recursive: true });
      writeFileSync(full(file), clean);
      written.set(file, clean);
      return [];
    },

    addFile(entry) {
      if (approved.has(entry?.path)) return [];
      if (approved.size >= MAX_FILES) return [`A run can change at most ${MAX_FILES} files.`];
      const problems = validateExtraEntry(project, entry);
      if (problems.length === 0) approved.set(entry.path, entry);
      return problems;
    },

    restore() {
      for (const [file, original] of originals) {
        if (original === null) rmSync(full(file), { force: true });
        else writeFileSync(full(file), original);
      }
      for (const dir of [...createdDirs].sort((a, b) => b.length - a.length)) {
        try {
          rmdirSync(dir); // only removes it if empty
        } catch {}
      }
    },

    entries: () => [...approved.values()],
    changed: () => [...originals].filter(([file, original]) => current(file) !== original).map(([file]) => file),
    missing: () => [...approved.keys()].filter((file) => !written.has(file)),
    attempt: () => Object.fromEntries(written),
  };
}
