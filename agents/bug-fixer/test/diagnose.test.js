import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { diagnose } from '../src/diagnose.js';
import { readTrace } from '../src/trace.js';
import { call, diagnosis, fakeProject } from './helpers.js';

const error = 'java.lang.NullPointerException: boom\n  at com.acme.Widget.go(Widget.java:12)';

async function run(replies, extra = {}) {
  const root = fakeProject();
  const seen = [];
  const ai = createAI({ provider: 'mock', mockModel: (r) => (seen.push(structuredClone(r.messages)), replies.shift() ?? {}) });
  const result = await diagnose({ ai, project: root, error, trace: readTrace(root, error), log: () => {}, ...extra });
  return { result, seen };
}

test('theFirstRequestShowsTheLinesFromTheError', async () => {
  const { result, seen } = await run([call('submit_diagnosis', diagnosis)]);
  assert.match(seen[0][0].content, /> *12 \| \/\/ widget line 12/);
  assert.deepEqual(result.files, diagnosis.files);
});

test('anInvalidDiagnosisIsSentBackAndACorrectedOneAccepted', async () => {
  const { result, seen } = await run([call('submit_diagnosis', { ...diagnosis, files: ['backend/pom.xml'] }), call('submit_diagnosis', diagnosis)]);
  assert.match(seen[1].at(-1).content, /only source files/);
  assert.equal(result.test, diagnosis.test);
});

test('aDiagnosisWrittenAsTextIsAccepted', async () => {
  const { result } = await run([{ text: `Here:\n${JSON.stringify(diagnosis)}` }]);
  assert.equal(result.cause, diagnosis.cause);
});

test('anErrorWithNoProjectFileSaysSo', async () => {
  const root = fakeProject();
  let first;
  const ai = createAI({ provider: 'mock', mockModel: (r) => ((first ??= r.messages[0].content), call('submit_diagnosis', diagnosis)) });
  await diagnose({ ai, project: root, error: 'Error: boom', trace: readTrace(root, 'Error: boom'), log: () => {} });
  assert.match(first, /No project file appears in the error/);
});

test('givesUpAfterTheTurnLimit', async () => {
  await assert.rejects(run([], { maxTurns: 2 }), /diagnosis after 2 turns/);
});
