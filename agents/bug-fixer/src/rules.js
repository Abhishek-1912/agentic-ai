// What a diagnosis may name, and what the fix may touch.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { existsExactly, isProtected, isTestFile, resolveInside } from '../../shared/paths.js';

export const MAX_SOURCES = 3;
/** The new test, the diagnosed files and anything the user allows later. */
export const MAX_FILES = 6;
const SOURCE = /^(backend\/src\/main\/java\/.+\.java|frontend\/src\/.+\.(ts|tsx|css))$/;
const JAVA_TEST = /^backend\/src\/test\/java\/(?:[A-Za-z_]\w*\/)*[A-Za-z_]\w*Test\.java$/;
const REACT_TEST = /^frontend\/src\/__tests__\/(?:[\w-]+\/)*[\w.-]+\.test\.tsx?$/;

const side = (file) => file.split('/')[0];

function plain(project, file) {
  try {
    return typeof file === 'string' && resolveInside(project, file).relative === file;
  } catch {
    return false;
  }
}

export function validateSource(project, file) {
  if (!plain(project, file)) return [`${file}: not a plain relative path inside the project.`];
  if (!SOURCE.test(file) || isTestFile(file)) return [`${file}: only source files under backend/src/main/java or frontend/src can be changed.`];
  if (isProtected(file)) return [`${file}: this is a configuration file and cannot be changed.`];
  if (!existsExactly(project, file)) return [`${file}: name an existing file, spelled exactly.`];
  return [];
}

export function validateDiagnosis(project, d) {
  const problems = [];
  if (typeof d?.cause !== 'string' || !d.cause.trim()) problems.push('Give the cause in a few sentences.');
  const files = Array.isArray(d?.files) ? d.files : [];
  if (files.length < 1 || files.length > MAX_SOURCES) problems.push(`"files" must list 1 to ${MAX_SOURCES} source files to change.`);
  else problems.push(...files.flatMap((file) => validateSource(project, file)));

  const test = d?.test;
  if (!plain(project, test) || !(JAVA_TEST.test(test) || REACT_TEST.test(test))) {
    problems.push(`The new test "${test}" must be backend/src/test/java/.../SomethingTest.java or frontend/src/__tests__/something.test.tsx.`);
  } else {
    if (existsSync(path.join(project, test))) problems.push(`${test} already exists; name a new test file.`);
    if (files.some((file) => typeof file === 'string' && side(file) !== side(test))) problems.push('The test and the files to change must be on the same side (all backend or all frontend).');
  }
  return problems;
}

export function testTarget(testPath) {
  if (testPath.startsWith('frontend/')) return { kind: 'react', moduleDir: 'frontend', testClass: null, testPath };
  const testClass = testPath.slice('backend/src/test/java/'.length, -'.java'.length).replaceAll('/', '.');
  return { kind: 'java', moduleDir: 'backend', testClass, testPath };
}
