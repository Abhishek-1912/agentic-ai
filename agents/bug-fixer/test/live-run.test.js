// Found in the first live run of this agent: the test writer guessed getters on a record,
// and a comment typed at the approval question never reached it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { classMap } from '../../shared/class-map.js';
import { estimateTokens } from '../../shared/history.js';
import { reproduce } from '../src/reproduce.js';
import { runBugFix } from '../src/run.js';
import { workspaceFor } from '../src/workspace.js';
import { call, diagnosis, fakeProject, javaTest, mavenFail, mavenPass, NEW_TEST, put, REACT, REACT_TEST, SRC, WIDGET } from './helpers.js';

const VIEW = `${SRC}/WidgetView.java`;
const record = 'package com.acme;\n\npublic record WidgetView(Long id, String label) {\n}\n';
const trace = { exception: 'NullPointerException', message: '', locations: [] };

async function firstRequest(root, d = diagnosis, extra = {}, limit) {
  const requests = [];
  const ai = createAI({ provider: 'mock', mockModel: (r) => (requests.push(structuredClone(r)), {}) });
  if (limit) ai.maxInputTokens = limit;
  await reproduce({ ai, project: root, error: 'boom', trace, diagnosis: d, workspace: workspaceFor(root, d.test), execute: async () => mavenPass, log: () => {}, ...extra });
  return requests[0];
}

test('theTestWriterIsToldHowTheProjectsClassesAreDeclared', async () => {
  const root = fakeProject();
  put(root, VIEW, record);
  const { messages } = await firstRequest(root);
  assert.match(messages[0].content, /com\.acme\.WidgetView: record WidgetView\(Long id, String label\)/);
  assert.match(messages[0].content, /name\(\), not getName\(\)/);
});

test('aReactTestGetsNoJavaClassList', async () => {
  const root = fakeProject();
  put(root, VIEW, record);
  const { messages } = await firstRequest(root, { ...diagnosis, files: [REACT], test: REACT_TEST });
  assert.doesNotMatch(messages[0].content, /WidgetView/);
});

test('whenTheListIsTooLongClassesTheCodeUsesKeepTheirSignature', () => {
  const root = fakeProject();
  put(root, VIEW, record);
  for (let i = 0; i < 40; i++) put(root, `${SRC}/Zed${i}.java`, `package com.acme;\n\npublic record Zed${i}(String aVeryLongComponentName, String another) {\n}\n`);
  const map = classMap(root, { maxChars: 2000, relevantTo: 'WidgetView view(Widget widget)' });
  assert.ok(map.length <= 2100, String(map.length));
  assert.match(map, /record WidgetView\(Long id, String label\)/);
  assert.match(map, /com\.acme\.Zed39$/m);
});

test('theFirstRequestStillFitsTheTokenLimitWithAManyClassProject', async () => {
  const root = fakeProject();
  put(root, WIDGET, `class Widget {\n${'  // a long line of code to fill the file up\n'.repeat(400)}}\n`);
  for (let i = 0; i < 120; i++) put(root, `${SRC}/Zed${i}.java`, `package com.acme;\n\npublic record Zed${i}(String aVeryLongComponentName, String another) {\n}\n`);
  const request = await firstRequest(root, diagnosis, { previousTest: javaTest + '// x\n'.repeat(2000), feedback: 'y'.repeat(3000) }, 4500);
  const size = estimateTokens([request.system, request.tools, request.messages]);
  assert.ok(size <= 4500, String(size));
});

test('aCommentAtTheApprovalQuestionReachesTheTestWriterWithTheAcceptedTest', async () => {
  const root = fakeProject({ git: true });
  const first = javaTest.replace('void shows()', 'void firstAcceptedVersion()');
  const replies = [call('submit_diagnosis', diagnosis), call('write_test', { content: first }), call('submit_diagnosis', diagnosis), call('write_test', { content: javaTest })];
  const requests = [];
  const logs = [];
  const answers = ['also check the id', 'n'];
  const ai = createAI({ provider: 'mock', mockModel: (r) => (requests.push(structuredClone(r)), replies.shift() ?? {}) });
  await runBugFix({
    ai, project: root, error: 'java.lang.NullPointerException: boom',
    ask: async () => answers.shift(),
    check: async () => ({ passed: true, summary: 'PASSED' }),
    execute: async () => mavenFail,
    log: (type, data) => logs.push({ type, ...data }),
  });
  const rewrite = requests[3].messages[0].content;
  assert.match(rewrite, /firstAcceptedVersion/);
  assert.match(rewrite, /also check the id/);
  assert.doesNotMatch(requests[1].messages[0].content, /previous test/i);
  assert.ok(logs.some((l) => l.type === 'note' && /comment/.test(l.text)), 'the user is told the answer was taken as a comment');
  assert.ok(requests[3].messages[0].content.includes(NEW_TEST));
});
