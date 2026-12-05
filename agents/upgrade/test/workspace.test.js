import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { diffText } from '../../shared/diff.js';
import { notesFor } from '../src/notes.js';
import { validateTarget, workspaceFor } from '../src/workspace.js';
import { API_TEST, dependency, fakeProject, git, MOCK_TEST, mockTest, POM, pom, PROPS, SERVICE, SQL } from './helpers.js';

const project = () => fakeProject({ files: { [MOCK_TEST]: mockTest } });
const read = (root, file) => readFileSync(path.join(root, file), 'utf8');

test('javaDependenciesAndSettingsAreAllowed', () => {
  const root = project();
  for (const file of [SERVICE, MOCK_TEST, POM, PROPS]) assert.deepEqual(validateTarget(root, file, [MOCK_TEST]), [], file);
});

test('workingTestsSqlAndOtherFilesAreRefused', () => {
  const root = project();
  for (const file of [API_TEST, SQL, 'upgrade-probes.json', 'frontend/src/types.ts', '../x.java', '.env', 'backend/src/main/java/com/acme/New.java']) {
    assert.ok(validateTarget(root, file, [MOCK_TEST]).length, file);
  }
  const workspace = workspaceFor(root, [SERVICE, API_TEST, SQL], []);
  assert.deepEqual(workspace.entries().map((e) => e.path), [SERVICE]);
});

test('onlySafeSettings', () => {
  const root = project();
  const workspace = workspaceFor(root, [PROPS], []);
  const was = read(root, PROPS);
  assert.deepEqual(workspace.preview(PROPS, `${was}spring.jackson.default-property-inclusion=non_null\n# a comment\n`), []);
  const refused = [
    was.replace('jdbc:h2:mem:acme', 'jdbc:h2:mem:acme;INIT=RUNSCRIPT FROM x'),
    `${was}spring.sql.init.mode=always\n`,
    `${was}spring.jackson.time-zone=UTC\\\n`,
    `${was}spring.sql.init.mode always\n`,
    `${was}spring.web.resources.static-locations=file:/\n`,
    `${was}spring.web.resources.static-locations=classpath:/\n`,
    `${was}spring.mvc.servlet.path=\${HOME}\n`,
    was.replace('spring.h2.console.enabled=true\n', ''),
  ];
  for (const content of refused) assert.ok(workspace.preview(PROPS, content).length, content);
  assert.ok(workspace.write(PROPS, refused[1]).length);
  assert.equal(read(root, PROPS), was);
});

test('onlyDependenciesChangeInThePom', () => {
  const root = fakeProject();
  const workspace = workspaceFor(root, [POM], []);
  assert.ok(workspace.preview(POM, pom().replace('3.5.16', '3.5.15')).length);
  assert.deepEqual(workspace.preview(POM, pom().replace('    </dependencies>', `${dependency('org.example', 'x')}    </dependencies>`)), []);
});

test('aTestCannotBeWeakened', () => {
  const root = project();
  const workspace = workspaceFor(root, [MOCK_TEST], [MOCK_TEST]);
  assert.ok(workspace.write(MOCK_TEST, 'package com.acme;\n\nclass ItemMockTest {\n}\n').length);
  assert.equal(git(root, 'status', '--porcelain').trim(), '');
});

test('onlyMatchingNotes', () => {
  const notes = notesFor('[ERROR] package org.springframework.boot.test.mock.mockito does not exist');
  assert.match(notes, /@MockitoBean/);
  assert.doesNotMatch(notes, /tools\.jackson/);
  assert.equal(notesFor('something unrelated'), '');
  const all = notesFor('MockBean MockMvc missing table ObjectMapper TestRestTemplate h2-console');
  assert.equal(all.split('\n').length, 3);
});

test('theDifferenceBetweenTwoTexts', () => {
  assert.match(diffText('a\n', 'b\n'), /-a\n\+b/);
  assert.equal(diffText('a\n', 'a\n'), '(no change)');
});
