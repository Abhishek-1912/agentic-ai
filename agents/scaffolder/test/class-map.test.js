// Found in the third live build: files were written blind to other classes, so the model invented a package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { buildFiles } from '../src/builder.js';
import { classMap } from '../../shared/class-map.js';
import { createWorkspace } from '../src/workspace.js';
import { call, entry, fakeProject, JAVA, planOf } from './helpers.js';

const RULE = `package com.acme.common;

/** Thrown for a broken rule. */
public class RuleException extends RuntimeException {
    public RuleException(String message) {
        super(message);
    }
}
`;
const REQUEST = `package com.acme.common;

public record NameRequest(
        @NotBlank(message = "name is required") String name,
        @Size(max = 5) String code) {
}
`;
const THING = `package com.acme;

@Entity
public class Thing {
    protected Thing() {
    }

    public Thing(String name) {
    }
}
`;
const project = (extra = {}) => fakeProject({ [`${JAVA}/common/RuleException.java`]: RULE, [`${JAVA}/common/NameRequest.java`]: REQUEST, [`${JAVA}/Thing.java`]: THING, ...extra });

async function requests(root, plan, contentFor, limit) {
  const seen = [];
  let next = 0;
  const ai = createAI({ provider: 'mock', mockModel: (r) => (seen.push(r.messages[0].content), call('write_file', { content: contentFor[next++] })) });
  if (limit) ai.maxInputTokens = limit;
  await buildFiles({ ai, project: root, ticket: 't', plan, workspace: createWorkspace(root, plan), log: () => {} });
  return seen;
}

test('theClassMapGivesFullNamesAndHowToConstructThem', () => {
  const map = classMap(project());
  assert.match(map, /com\.acme\.common\.RuleException: class RuleException extends RuntimeException; new RuleException\(String message\)/);
  assert.match(map, /com\.acme\.common\.NameRequest: record NameRequest\( ?String name, String code ?\)/);
  assert.match(map, /com\.acme\.Thing: class Thing; new Thing\(String name\)/);
  assert.doesNotMatch(map, /new Thing\(\)|Thrown for|NotBlank|WidgetTest/);
});

test('eachJavaRequestListsExistingClassesIncludingOnesWrittenEarlierInTheRun', async () => {
  const plan = planOf(entry(`${JAVA}/Fresh.java`), entry(`${JAVA}/Second.java`));
  const seen = await requests(project(), plan, ['package com.acme;\n\npublic record Fresh(Long id) {\n}\n', 'package com.acme;\n\npublic class Second {\n}\n']);
  assert.match(seen[0], /com\.acme\.common\.RuleException/);
  assert.doesNotMatch(seen[0], /com\.acme\.Fresh:/);
  assert.match(seen[1], /com\.acme\.Fresh: record Fresh\(Long id\)/);
});

test('frontendRequestsDoNotCarryTheJavaClassList', async () => {
  const seen = await requests(project(), planOf(entry('frontend/src/slug.ts')), ['export const a = 1;\n']);
  assert.doesNotMatch(seen[0], /com\.acme/);
});

test('aTightBudgetKeepsTheClassNamesOnly', async () => {
  const seen = await requests(project(), planOf(entry(`${JAVA}/Fresh.java`)), ['package com.acme;\n\npublic class Fresh {\n}\n'], 100);
  assert.match(seen[0], /com\.acme\.common\.RuleException/);
  assert.doesNotMatch(seen[0], /new RuleException/);
});

test('aLargeProjectListsNamesOnlySoTheRequestStaysSmall', () => {
  const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`${JAVA}/Big${i}.java`, `package com.acme;\n\npublic record Big${i}(String aVeryLongComponentName, String another) {\n}\n`]));
  const map = classMap(fakeProject(many));
  assert.ok(map.length <= 5100, String(map.length));
  assert.match(map, /com\.acme\.Big0$/m);
});

test('aProjectTheSizeOfTheSampleAppAfterTheFeatureKeepsSignatures', () => {
  const some = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${JAVA}/Mid${i}.java`, `package com.acme;\n\npublic record Mid${i}(String aVeryLongComponentName, String anotherLongName, Long id) {\n}\n`]));
  assert.match(classMap(fakeProject(some)), /com\.acme\.Mid39: record Mid39\(/);
});
