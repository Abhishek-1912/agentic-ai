import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTestFile, validatePlan } from '../src/plan-rules.js';
import { entry, fakeProject, JAVA, MIG, planOf } from './helpers.js';

const root = fakeProject();
const problems = (...files) => validatePlan(root, planOf(...files)).join('\n');

test('acceptsAValidPlan', () => {
  assert.deepEqual(validatePlan(root, planOf(
    entry(`${MIG}/V3__add_categories.sql`, 'create', [`${MIG}/V1__a.sql`]),
    entry(`${JAVA}/Category.java`, 'create', [`${JAVA}/Widget.java`]),
    entry(`${JAVA}/CategoryService.java`, 'create', [`${JAVA}/Category.java`]),
    entry('frontend/src/App.tsx', 'edit'),
  )), []);
});

test('rejectsEditingAnExistingMigration', () => {
  assert.match(problems(entry(`${MIG}/V1__a.sql`, 'edit')), /migration/i);
});

test('rejectsWrongMigrationNumber', () => {
  assert.match(problems(entry(`${MIG}/V2__x.sql`)), /migration/i);
  assert.match(problems(entry(`${MIG}/V5__x.sql`)), /migration/i);
  assert.match(problems(entry(`${MIG}/x.sql`)), /migration/i);
  assert.equal(problems(entry(`${MIG}/V3__x.sql`), entry(`${MIG}/V4__y.sql`)), '');
});

test('rejectsFilesOutsideWritableRoots', () => {
  for (const p of ['backend/pom.xml', 'frontend/package.json', 'frontend/vite.config.ts', '.env', '../x.ts', 'frontend/src/test-setup.ts', 'frontend/src/vite-env.d.ts']) {
    assert.notEqual(problems(entry(p, 'edit')), '', p);
    assert.notEqual(problems(entry(p, 'create')), '', p);
  }
});

test('rejectsWrongAction', () => {
  assert.match(problems(entry(`${JAVA}/Widget.java`, 'create')), /already exists/);
  assert.match(problems(entry(`${JAVA}/Nope.java`, 'edit')), /does not exist/);
  assert.match(problems(entry(`${JAVA}/Widget.java`, 'delete')), /create or edit/);
});

test('rejectsTooManyDuplicateOrEmpty', () => {
  assert.match(problems(...Array.from({ length: 21 }, (_, i) => entry(`${JAVA}/C${i}.java`))), /20/);
  assert.match(problems(entry(`${JAVA}/D.java`), entry(`${JAVA}/D.java`)), /twice/);
  assert.match(validatePlan(root, planOf()).join(), /no files/);
  assert.notEqual(validatePlan(root, {}).length, 0);
  assert.notEqual(validatePlan(root, { summary: 's', files: [null] }).length, 0);
});

test('rejectsNonCanonicalPaths', () => {
  assert.notEqual(problems(entry(`${JAVA}/../acme/Widget.java`, 'edit')), '');
});

test('rejectsBadReads', () => {
  assert.match(problems(entry(`${JAVA}/E.java`, 'create', ['a', 'b', 'c', 'd'])), /3/);
  assert.notEqual(problems(entry(`${JAVA}/E.java`, 'create', ['.env'])), '');
  assert.match(problems(entry(`${JAVA}/E.java`, 'create', [`${JAVA}/Later.java`]), entry(`${JAVA}/Later.java`)), /read/);
});

test('rejectsOtherFileTypes', () => {
  assert.match(problems(entry('frontend/src/a.json')), /file type/);
});

test('recognisesTestFiles', () => {
  assert.ok(isTestFile('backend/src/test/java/com/acme/WidgetTest.java'));
  assert.ok(isTestFile('frontend/src/App.test.tsx'));
  assert.ok(isTestFile('frontend/src/__tests__/a.tsx'));
  assert.ok(!isTestFile('frontend/src/App.tsx'));
});

test('rejectsNewTestFilesButAllowsEditingExistingOnes', () => {
  assert.match(problems(entry('backend/src/test/java/com/acme/NewTest.java')), /new test/i);
  assert.match(problems(entry('frontend/src/__tests__/New.test.tsx')), /new test/i);
  assert.equal(problems(entry('backend/src/test/java/com/acme/WidgetTest.java', 'edit')), '');
});
