import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testTarget, validateDiagnosis, validateSource } from '../src/rules.js';
import { diagnosis, fakeProject, NEW_TEST, REACT, REACT_TEST, SRC, WIDGET } from './helpers.js';

const root = fakeProject();
const problems = (change) => validateDiagnosis(root, { ...diagnosis, ...change }).join('\n');

test('acceptsAJavaAndAReactDiagnosis', () => {
  assert.equal(problems({}), '');
  assert.equal(problems({ files: [REACT], test: REACT_TEST }), '');
});

test('rejectsABadTestPath', () => {
  assert.match(problems({ test: 'backend/src/test/java/com/acme/WidgetTest.java' }), /already exists/);
  assert.match(problems({ test: 'backend/src/test/java/com/acme/widgettest.java' }), /exists|must be/);
  assert.match(problems({ test: `${SRC}/WidgetBugTest.java` }), /must be/);
  assert.match(problems({ test: 'frontend/src/PageBug.test.tsx', files: [REACT] }), /must be/);
  assert.match(problems({ test: '../WidgetBugTest.java' }), /outside|must be/);
});

test('rejectsBadSourceFiles', () => {
  assert.match(problems({ files: [`${SRC}/Nope.java`] }), /existing/);
  assert.match(problems({ files: [`${SRC}/widget.java`] }), /existing/);
  assert.match(problems({ files: ['backend/src/main/resources/db/migration/V1__a.sql'] }), /only source files/);
  assert.match(problems({ files: ['backend/pom.xml'] }), /only source files/);
  assert.match(problems({ files: ['backend/src/test/java/com/acme/WidgetTest.java'] }), /only source files/);
  assert.match(problems({ files: ['frontend/src/test-setup.ts'], test: REACT_TEST }), /configuration/);
  assert.match(problems({ files: [WIDGET, `${SRC}/Other.java`, `${SRC}/Third.java`, `${SRC}/Fourth.java`] }), /1 to 3/);
  assert.match(problems({ files: [] }), /1 to 3/);
  assert.match(problems({ files: [REACT] }), /same side/);
  assert.match(problems({ cause: '' }), /cause/);
  assert.deepEqual(validateSource(root, WIDGET), []);
});

test('theTargetNamesTheTestToRun', () => {
  assert.deepEqual(testTarget(NEW_TEST), { kind: 'java', moduleDir: 'backend', testClass: 'com.acme.WidgetBugTest', testPath: NEW_TEST });
  assert.equal(testTarget(REACT_TEST).kind, 'react');
});
