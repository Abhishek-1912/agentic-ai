import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootVersion, planUpgrade, TARGET } from '../src/rules.js';
import { API_TEST, apiTest, dependency, fakeProject, git, NEW_IMPORT, OLD_IMPORT, POM, pom, PROPS, record, REQUEST, SHAPE, TEST_SCOPE } from './helpers.js';

const ids = (plan) => plan.applied.map((rule) => rule.id);
const times = (text, piece) => text.split(piece).length - 1;

test('theVersionIsReadFromTheBootParentOnly', () => {
  assert.equal(bootVersion(fakeProject()), '3.5.16');
  assert.equal(bootVersion(fakeProject({ pom: pom().replace('spring-boot-starter-parent', 'other-parent') })), null);
  assert.equal(bootVersion(fakeProject({ files: { [POM]: null } })), null);
});

test('everyRuleAppliesToTheSampleShape', () => {
  const root = fakeProject();
  const plan = planUpgrade(root);
  assert.deepEqual(ids(plan), ['version', 'webmvc', 'flyway', 'h2console', 'mockmvc', 'primitives']);
  const xml = plan.files.get(POM);
  assert.equal(TARGET, '4.0.10');
  assert.match(xml, /<version>4\.0\.10<\/version>/);
  for (const artifact of ['spring-boot-starter-webmvc', 'spring-boot-starter-flyway', 'spring-boot-h2console', 'spring-boot-starter-webmvc-test']) {
    assert.equal(times(xml, `<artifactId>${artifact}</artifactId>`), 1, artifact);
  }
  assert.match(xml, /spring-boot-starter-webmvc-test<\/artifactId>\s*<scope>test<\/scope>/);
  assert.doesNotMatch(xml, /<artifactId>flyway-core</);
  assert.doesNotMatch(xml, /<artifactId>spring-boot-starter-web</);
  assert.match(plan.files.get(API_TEST), new RegExp(`import ${NEW_IMPORT};`));
  assert.match(plan.files.get(PROPS), /^spring\.jackson\.deserialization\.fail-on-null-for-primitives=false$/m);
  assert.ok(plan.applied.every((rule) => rule.what));
  assert.equal(git(root, 'status', '--porcelain').trim(), '', 'planning writes nothing');
});

test('rulesThatDoNotFitAreLeftOut', () => {
  const root = fakeProject({
    pom: pom([SHAPE[0], SHAPE[3]]),
    files: { [PROPS]: '# spring.h2.console.enabled=true\n', [API_TEST]: null, [REQUEST]: record('@NotNull Integer rating,\n        List<String> tags') },
  });
  const plan = planUpgrade(root);
  assert.deepEqual(ids(plan), ['version', 'webmvc']);
  assert.deepEqual([...plan.files.keys()], [POM]);
});

test('nothingIsAddedTwice', () => {
  const boot = (artifact, extra) => dependency('org.springframework.boot', artifact, extra);
  const already = [...SHAPE, boot('spring-boot-starter-webmvc'), boot('spring-boot-h2console'), boot('spring-boot-starter-webmvc-test', TEST_SCOPE), boot('spring-boot-starter-flyway')];
  const props = 'spring.h2.console.enabled=true\nspring.jackson.deserialization.fail-on-null-for-primitives=true\n';
  const plan = planUpgrade(fakeProject({ pom: pom(already), files: { [PROPS]: props, [API_TEST]: apiTest } }));
  const xml = plan.files.get(POM);
  for (const artifact of ['spring-boot-starter-webmvc', 'spring-boot-h2console', 'spring-boot-starter-webmvc-test', 'spring-boot-starter-flyway']) {
    assert.equal(times(xml, `<artifactId>${artifact}</artifactId>`), 1, artifact);
  }
  assert.doesNotMatch(xml, /<artifactId>(flyway-core|spring-boot-starter-web)</);
  assert.equal(plan.files.has(PROPS), false, 'an existing setting is the owner\'s choice');
  assert.doesNotMatch(plan.files.get(API_TEST), new RegExp(OLD_IMPORT));
});

test('onlyTheParentVersionChanges', () => {
  const other = dependency('org.example', 'lib', '            <version>3.5.16</version>\n');
  const xml = planUpgrade(fakeProject({ pom: pom([...SHAPE, other]) })).files.get(POM);
  assert.equal(times(xml, '<version>3.5.16</version>'), 1);
});

test('aCommentIsNotADependency', () => {
  const comment = `        <!--\n${dependency('org.flywaydb', 'flyway-core')}        -->\n`;
  const plan = planUpgrade(fakeProject({ pom: pom([SHAPE[0], comment]) }));
  assert.ok(!ids(plan).includes('flyway'));
});
