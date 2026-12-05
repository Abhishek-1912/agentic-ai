// What a plan is allowed to touch. Checked before the user sees it, and again for any file requested later.
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveInside } from '../../shared/paths.js';

export const MAX_FILES = 20;
const MAX_READS = 3;
const MIGRATIONS = 'backend/src/main/resources/db/migration';
const ROOTS = ['backend/src/main/java', MIGRATIONS, 'backend/src/test/java', 'frontend/src'];
const EXTENSIONS = ['.java', '.sql', '.ts', '.tsx', '.css'];
const PROTECTED = /(^|\/)(test-setup\.tsx?|[^/]*\.d\.ts)$/i;

export const isTestFile = (file) => /^backend\/src\/test\/|(^|\/)__tests__\/|\.(test|spec)\.tsx?$/i.test(file);
export const isMigration = (file) => file.startsWith(`${MIGRATIONS}/`);

const version = (file) => Number(path.posix.basename(file).match(/^V(\d+)__\w+\.sql$/)?.[1] ?? NaN);

function latestVersion(project) {
  const dir = path.join(project, MIGRATIONS);
  const versions = existsSync(dir) ? readdirSync(dir).map(version).filter(Number.isFinite) : [];
  return Math.max(0, ...versions);
}

/** True only if the file exists with exactly this spelling (macOS file names ignore case). */
function existsExactly(project, relative) {
  let folder = project;
  for (const part of relative.split('/')) {
    if (!existsSync(folder) || !statSync(folder).isDirectory() || !readdirSync(folder).includes(part)) return false;
    folder = path.join(folder, part);
  }
  return statSync(folder).isFile();
}

function readable(project, file, earlier) {
  if (earlier.has(file)) return true;
  try {
    return existsExactly(project, resolveInside(project, file).relative);
  } catch {
    return false;
  }
}

/** Problems with one planned file. `earlier` holds the paths planned before it. */
export function validateEntry(project, entry, earlier = new Set()) {
  const file = entry?.path;
  if (typeof file !== 'string' || !file) return ['Every file needs a path.'];
  const problems = [];
  const say = (text) => problems.push(`${file}: ${text}`);
  try {
    if (resolveInside(project, file).relative !== file) say('write the path in its plain relative form.');
  } catch (error) {
    return [`${file}: ${error.message}`];
  }
  if (!ROOTS.some((root) => file.startsWith(`${root}/`))) say(`only files under ${ROOTS.join(', ')} can be written.`);
  if (PROTECTED.test(file)) say('this is a configuration file and cannot be changed.');
  if (!EXTENSIONS.includes(path.posix.extname(file))) say(`file type not allowed (use ${EXTENSIONS.join(' ')}).`);
  if (entry.action !== 'create' && entry.action !== 'edit') say('action must be create or edit.');
  else if (entry.action === 'create' && existsSync(path.join(project, file))) say('already exists; use edit.');
  else if (entry.action === 'edit' && !existsExactly(project, file)) say('does not exist; use create.');

  if (entry.action === 'create' && isTestFile(file)) say('do not create new test files; the test writer agent does that.');

  if (isMigration(file) !== file.endsWith('.sql')) say(`SQL files are only allowed as migrations in ${MIGRATIONS}.`);
  else if (isMigration(file)) {
    if (entry.action === 'edit') say('existing migration files are read-only; create a new migration.');
    else if (!Number.isFinite(version(file))) say('a migration must be named V<number>__<description>.sql.');
  }

  const reads = entry.reads ?? [];
  if (!Array.isArray(reads) || reads.length > MAX_READS) say(`reads must be a list of at most ${MAX_READS} files.`);
  else for (const r of reads) if (typeof r !== 'string' || !readable(project, r, earlier)) say(`cannot read "${r}"; list an existing file or one planned earlier.`);
  return problems;
}

export function validatePlan(project, plan) {
  if (!plan || typeof plan.summary !== 'string' || !Array.isArray(plan.files)) return ['A plan needs a summary and a list of files.'];
  if (plan.files.length === 0) return ['The plan has no files.'];
  if (plan.files.length > MAX_FILES) return [`A plan can have at most ${MAX_FILES} files.`];

  const earlier = new Set();
  const problems = [];
  for (const entry of plan.files) {
    problems.push(...validateEntry(project, entry, earlier));
    // macOS ignores letter case in file names, so Foo.ts and foo.ts are the same file.
    const lower = String(entry?.path).toLowerCase();
    if ([...earlier].some((p) => String(p).toLowerCase() === lower)) problems.push(`${entry.path}: listed twice.`);
    earlier.add(entry?.path);
  }

  const added = plan.files.filter((f) => f?.action === 'create' && typeof f.path === 'string' && isMigration(f.path));
  const versions = added.map((f) => version(f.path)).sort((a, b) => a - b);
  const next = latestVersion(project) + 1;
  if (versions.some((v, i) => v !== next + i)) problems.push(`New migration versions must continue from V${next}.`);
  return problems;
}

/** A file asked for during the fix loop, when earlier files already exist on disk. */
export function validateExtraEntry(project, entry) {
  const problems = validateEntry(project, entry);
  if (problems.length === 0 && isMigration(entry.path) && version(entry.path) !== latestVersion(project) + 1) {
    problems.push(`${entry.path}: new migration versions must continue from V${latestVersion(project) + 1}.`);
  }
  return problems;
}
