// Turns "PricingService" or "RatingStars" into everything the agent needs to know about the target.
import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const posix = (p) => p.split(path.sep).join('/');

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

export function sourceFiles(project) {
  const java = walk(path.join(project, 'backend/src/main/java')).filter((f) => f.endsWith('.java'));
  const web = walk(path.join(project, 'frontend/src')).filter(
    (f) => /\.tsx?$/.test(f) && !/__tests__|\.test\.|test-setup|\.d\.ts$/.test(f),
  );
  return [...java, ...web].map((f) => posix(path.relative(project, f))).sort();
}

/**
 * @param {string} project - project root containing backend/ and frontend/
 * @param {string} query   - a class/component name, or a path to its source file
 * @param {{ suffix?: string }} [options] - suffix keeps mock-mode files apart from real ones
 */
export function resolveTarget(project, query, { suffix = '' } = {}) {
  const files = sourceFiles(project);
  const wanted = posix(query).replace(/^\.\//, '');
  const matches = files.filter(
    (f) => f === wanted || wanted.endsWith(`/${f}`) || path.posix.basename(f).replace(/\.\w+$/, '') === wanted,
  );
  if (matches.length === 0) throw new Error(`No source file matches "${query}" under ${project}.`);
  if (matches.length > 1) throw new Error(`"${query}" is ambiguous:\n  ${matches.join('\n  ')}\nPass the full path.`);

  const sourcePath = matches[0];
  const name = path.posix.basename(sourcePath).replace(/\.\w+$/, '');

  if (sourcePath.endsWith('.java')) {
    const relative = sourcePath.slice('backend/src/main/java/'.length);
    const pkg = path.posix.dirname(relative);
    const testName = `${name}${suffix}Test`;
    return {
      kind: 'java',
      name,
      sourcePath,
      testPath: `backend/src/test/java/${pkg}/${testName}.java`,
      testDir: 'backend/src/test/java',
      moduleDir: 'backend',
      testClass: `${pkg.replaceAll('/', '.')}.${testName}`,
    };
  }

  const relative = sourcePath.slice('frontend/src/'.length).replace(/\.tsx?$/, '');
  const extension = sourcePath.endsWith('.tsx') ? 'tsx' : 'ts';
  const mark = suffix ? `.${suffix.toLowerCase()}` : '';
  const testPath = `frontend/src/__tests__/${relative}${mark}.test.${extension}`;
  return {
    kind: 'react',
    name,
    sourcePath,
    testPath,
    testDir: 'frontend/src/__tests__',
    moduleDir: 'frontend',
    importPath: path.posix.relative(path.posix.dirname(testPath), sourcePath.replace(/\.tsx?$/, '')),
  };
}
