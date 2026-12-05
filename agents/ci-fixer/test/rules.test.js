import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPom } from '../src/pom.js';
import { validateTarget } from '../src/rules.js';
import { workspaceFor } from '../src/workspace.js';
import { CARD, CARD_TEST, cardTest, dependency, fakeProject, JAVA_TEST, pom, POM } from './helpers.js';

const withDependency = (text) => pom.replace('    </dependencies>', `${text}    </dependencies>`);

test('aPlainDependencyMayBeAdded', () => {
  assert.deepEqual(checkPom(pom, withDependency(dependency('validation', '            <version>${v.version}</version>\n            <scope>test</scope>\n'))), []);
  const sample = readFileSync(fileURLToPath(new URL('../../../sample-app/backend/pom.xml', import.meta.url)), 'utf8');
  assert.deepEqual(checkPom(sample, sample), []);
});

test('anythingElseInThePomIsRefused', () => {
  const bad = {
    plugin: pom.replace('        <plugins>\n', '        <plugins>\n            <plugin><artifactId>x</artifactId></plugin>\n'),
    repository: pom.replace('    <build>', '    <repositories><repository><url>http://x</url></repository></repositories>\n    <build>'),
    parent: pom.replace('<version>1.0.0</version>', '<version>2.0.0</version>'),
    systemPath: withDependency(dependency('x', '            <systemPath>/tmp/x.jar</systemPath>\n')),
    system: withDependency(dependency('x', '            <scope>system</scope>\n')),
    exclusions: withDependency(dependency('x', '            <exclusions></exclusions>\n')),
    environment: withDependency(dependency('x', '            <version>${env.HOME}</version>\n')),
    second: withDependency('    </dependencies>\n    <dependencies>\n'),
    cdata: withDependency(dependency('<![CDATA[x]]>')),
    doctype: pom.replace('<project>', '<!DOCTYPE project>\n<project>'),
    comment: withDependency('<!--\n'),
    stray: withDependency('<plugin></plugin>\n'),
  };
  for (const [name, after] of Object.entries(bad)) assert.ok(checkPom(pom, after).length, name);
});

test('onlySourcesBrokenTestsAndThePomMayBeNamed', () => {
  const root = fakeProject();
  assert.deepEqual(validateTarget(root, CARD, []), []);
  assert.deepEqual(validateTarget(root, POM, []), []);
  assert.ok(validateTarget(root, CARD_TEST, []).length);
  assert.deepEqual(validateTarget(root, CARD_TEST, [CARD_TEST]), []);
  assert.deepEqual(validateTarget(root, JAVA_TEST, [JAVA_TEST]), []);
  for (const file of ['.github/workflows/ci.yml', 'frontend/package.json', 'backend/src/main/resources/application.properties', 'frontend/src/New.tsx', 'frontend/src/test-setup.ts', '.env', '../x.ts', undefined]) {
    assert.ok(validateTarget(root, file, [file]).length, String(file));
  }
});

test('theWorkspaceRefusesCheatingAndPreviewWritesNothing', () => {
  const root = fakeProject();
  const workspace = workspaceFor(root, [CARD, CARD_TEST, POM], [CARD_TEST]);
  assert.match(workspace.write(CARD, 'export const a = 1 as never;\n').join(), /cast/);
  assert.match(workspace.write(CARD_TEST, cardTest.replace('  expect(1 + 1).toBe(2);\n', '')).join(), /assertions/);
  assert.ok(workspace.write(POM, pom.replace('1.0.0', '9')).length);
  assert.deepEqual(workspace.preview(POM, withDependency(dependency('validation'))), []);
  assert.ok(workspace.preview(POM, pom.replace('1.0.0', '9')).length);
  assert.equal(readFileSync(path.join(root, POM), 'utf8'), pom);
  assert.ok(workspace.addFile({ path: 'frontend/package.json', action: 'edit' }).length);
});
