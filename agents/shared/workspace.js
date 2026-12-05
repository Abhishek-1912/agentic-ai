// The only way an agent can write. Rules are applied here, and everything can be undone.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { countAssertions, countTests, forbiddenPatterns, skipsTests } from './content.js';
import { resolveInside } from './paths.js';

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

/** Unwraps a reply that is one fenced block, optionally after a short "Here is the file:" line. */
function stripFences(text) {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n');
  const fences = lines.flatMap((line, i) => (line.startsWith('```') ? [i] : []));
  if (fences.length !== 2 || fences[1] !== lines.length - 1 || !/^```[ \t]*[\w+-]*[ \t]*$/.test(lines[fences[0]])) return text;
  const before = lines.slice(0, fences[0]).filter((line) => line.trim());
  if (before.length > 1 || (before.length === 1 && !before[0].trim().endsWith(':'))) return text;
  return lines.slice(fences[0] + 1, fences[1]).join('\n');
}

function checkContent(file, content, original, isTestFile) {
  const kind = KINDS[path.posix.extname(file)];
  if (!kind) return [];
  const problems = [];
  const hit = forbiddenPatterns(kind, content).find((pattern) => !pattern.test(original ?? ''));
  if (hit) {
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

/** `rules` says what a test file is, how many files a run may touch and which extra files are allowed. */
export function createWorkspace(project, plan, { isTestFile, maxFiles, validateExtra }) {
  const frozen = new Set();
  const approved = new Map(plan.files.map((f) => [f.path, f]));
  const originals = new Map(); // path -> content before the run, or null if it did not exist
  const written = new Map();
  const createdDirs = new Set();
  const full = (file) => path.join(project, file);
  const current = (file) => (existsSync(full(file)) ? readFileSync(full(file), 'utf8') : null);

  return {
    write(file, content) {
      if (frozen.has(file)) return [`${file} is frozen and cannot be changed.`];
      if (!approved.has(file)) return [`${file} is not in the approved plan. Planned files:\n${[...approved.keys()].join('\n')}`];
      if (typeof content !== 'string' || !content.trim()) return ['The file content is empty. Send the complete file.'];
      let clean = stripFences(content);
      if (!clean.endsWith('\n')) clean += '\n';
      if (resolveInside(project, file).relative !== file) return [`${file} resolves to a different location.`];
      const original = originals.has(file) ? originals.get(file) : current(file);
      const problems = checkContent(file, clean, original, isTestFile);
      if (problems.length) return problems;

      originals.set(file, original);
      for (let dir = path.dirname(full(file)); !existsSync(dir); dir = path.dirname(dir)) createdDirs.add(dir);
      mkdirSync(path.dirname(full(file)), { recursive: true });
      writeFileSync(full(file), clean);
      written.set(file, clean);
      return [];
    },

    /** Why this extra file could not be added; empty if it could. Adds nothing. */
    check(entry) {
      if (approved.has(entry?.path)) return [];
      const clash = [...approved.keys()].find((file) => file.toLowerCase() === String(entry?.path).toLowerCase());
      if (clash) return [`${entry.path} differs from the planned ${clash} only in letter case.`];
      if (approved.size >= maxFiles) return [`A run can change at most ${maxFiles} files.`];
      return validateExtra(project, entry);
    },

    addFile(entry) {
      const problems = this.check(entry);
      if (problems.length === 0) approved.set(entry.path, approved.get(entry.path) ?? entry);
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

    freeze: (file) => void frozen.add(file),
    entries: () => [...approved.values()],
    changed: () => [...originals].filter(([file, original]) => current(file) !== original).map(([file]) => file),
    missing: () => [...approved.keys()].filter((file) => !written.has(file)),
    attempt: () => Object.fromEntries(written),
  };
}
