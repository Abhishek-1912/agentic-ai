import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAI } from '../../shared/ai.js';
import { formatPlan, parseAnswer } from '../src/approval.js';
import { buildFiles } from '../src/builder.js';
import { createWorkspace } from '../src/workspace.js';
import { fixErrors } from '../src/fixer.js';
import { verify } from '../src/verify.js';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createMockModel, MOCK_FILE } from '../src/mock.js';
import { runScaffold } from '../src/run.js';
import { makePlan } from '../src/planner.js';
import { call, entry, fakeProject, JAVA, MIG, planOf } from './helpers.js';

const log = () => {};
/** A fake model: each turn is the next item (the last one repeats). Records what it was sent. */
export function fakeAI(...turns) {
  const requests = [];
  const ai = createAI({
    provider: 'mock',
    mockModel: (request) => {
      requests.push(structuredClone({ system: request.system, messages: request.messages }));
      const next = turns[Math.min(requests.length - 1, turns.length - 1)];
      if (next instanceof Error) throw next;
      return next;
    },
  });
  ai.requests = requests;
  return ai;
}

const good = planOf(entry(`${JAVA}/Category.java`));
const bad = planOf(entry(`${MIG}/V1__a.sql`, 'edit'));

test('returnsAValidPlan', async () => {
  const ai = fakeAI(call('submit_plan', good));
  const plan = await makePlan({ ai, project: fakeProject(), ticket: 'add categories', log });
  assert.deepEqual(plan, good);
  assert.match(ai.requests[0].messages[0].content, /add categories/);
});

test('sendsRuleProblemsBackToTheModel', async () => {
  const ai = fakeAI(call('read_file', { path: `${JAVA}/Widget.java` }), call('submit_plan', bad), call('submit_plan', good));
  assert.deepEqual(await makePlan({ ai, project: fakeProject(), ticket: 't', log }), good);
  assert.match(ai.requests[2].messages.at(-1).content, /read-only/);
});

test('givesUpAfterMaxTurns', async () => {
  await assert.rejects(makePlan({ ai: fakeAI(call('submit_plan', bad)), project: fakeProject(), ticket: 't', log, maxTurns: 3 }), /plan/i);
});

test('revisionsIncludeThePreviousPlanAndFeedback', async () => {
  const ai = fakeAI(call('submit_plan', good));
  await makePlan({ ai, project: fakeProject(), ticket: 't', log, previous: good, feedback: 'add a description field' });
  assert.match(ai.requests[0].messages[0].content, /add a description field/);
  assert.match(ai.requests[0].messages[0].content, /Category\.java/);
});

test('parsesAnswers', () => {
  for (const yes of ['y', 'YES', ' y ']) assert.equal(parseAnswer(yes).decision, 'yes');
  for (const no of ['', 'n', 'No', undefined]) assert.equal(parseAnswer(no).decision, 'no');
  assert.deepEqual(parseAnswer('add a description field'), { decision: 'revise', feedback: 'add a description field' });
});

test('formatsAPlanForReview', () => {
  const text = formatPlan(good);
  assert.match(text, /do it/);
  assert.match(text, /create\s+backend\/src\/main\/java\/com\/acme\/Category\.java/);
});

const CATEGORY = `${JAVA}/Category.java`;
const SERVICE = `${JAVA}/CategoryService.java`;
const two = planOf(entry(CATEGORY), entry(SERVICE, 'create', [CATEGORY]));
const writing = (content) => call('write_file', { content });
function build(plan, ...turns) {
  const project = fakeProject();
  const workspace = createWorkspace(project, plan);
  const ai = fakeAI(...turns);
  return { project, workspace, ai, run: () => buildFiles({ ai, project, ticket: 'add categories', plan, workspace, log }) };
}

test('writesEveryPlannedFileInOrder', async () => {
  const s = build(two, writing('class Category {}'), writing('class CategoryService {}'));
  await s.run();
  assert.deepEqual(s.workspace.changed(), [CATEGORY, SERVICE]);
  assert.deepEqual(s.workspace.missing(), []);
});

test('laterFilesSeeEarlierOnes', async () => {
  const s = build(two, writing('class Category { int marker; }'), writing('class CategoryService {}'));
  await s.run();
  assert.match(s.ai.requests[1].messages[0].content, /int marker/);
  assert.equal(s.ai.requests[1].messages.length, 1);
});

test('editsShowTheCurrentContent', async () => {
  const s = build(planOf(entry(`${JAVA}/Widget.java`, 'edit')), writing('class Widget {}'));
  await s.run();
  assert.match(s.ai.requests[0].messages[0].content, /Widget\(String n\)/);
});

test('retriesWithTheRejectionReason', async () => {
  const s = build(planOf(entry(CATEGORY)), writing('class A { Object p = new ProcessBuilder(); }'), writing('class Category {}'));
  await s.run();
  assert.match(s.ai.requests[1].messages.at(-1).content, /may not run processes/);
});

test('failsAfterThreeBadAttempts', async () => {
  const s = build(planOf(entry(CATEGORY)), { text: 'I would write a class.' });
  await assert.rejects(s.run(), /Category\.java/);
  assert.equal(s.ai.requests.length, 3);
});

const WIDGET = `${JAVA}/Widget.java`;
const failure = { passed: false, stage: 'backend tests', summary: 'cannot find symbol' };
const writeAt = (p, content = 'class X {}') => call('write_file', { path: p, content });
const checks = call('run_checks');

function fixing(turns, results, extra = {}) {
  const project = fakeProject();
  const plan = planOf(entry(WIDGET, 'edit'));
  const workspace = createWorkspace(project, plan);
  const ai = fakeAI(...turns);
  const seen = [];
  const run = () => fixErrors({
    ai, project, ticket: 't', plan, workspace, failure,
    check: async () => results.shift() ?? failure,
    approveFile: async () => true,
    log: (type, data) => type === 'tool' && seen.push(data.result),
    ...extra,
  });
  return { project, workspace, ai, seen, run };
}

test('verifyStopsAtTheFirstFailingStage', async () => {
  const ran = [];
  const outputs = [{ exitCode: 0, output: '' }, { exitCode: 1, output: ' Failed Tests 1\nboom' }];
  const result = await verify({ project: '/p', execute: async (c) => (ran.push(c), outputs[ran.length - 1]) });
  assert.equal(result.passed, false);
  assert.equal(result.stage, 'frontend tests');
  assert.match(result.summary, /boom/);
  assert.equal(ran.length, 2);
  assert.deepEqual(ran[0].args, ['-B', '-ntp', 'test']);
});

test('verifyRunsAllFourCommands', async () => {
  const ran = [];
  const result = await verify({ project: '/p', execute: async (c) => (ran.push(c), { exitCode: 0, output: '' }) });
  assert.equal(result.passed, true);
  assert.equal(ran.length, 4);
});

test('fixerLoopsUntilChecksPass', async () => {
  const s = fixing([writeAt(WIDGET), checks, writeAt(WIDGET, 'class Y {}'), checks], [failure, { passed: true, summary: 'ok' }]);
  const result = await s.run();
  assert.equal(result.passed, true);
  assert.equal(result.turns, 4);
  assert.match(s.ai.requests[0].messages[0].content, /cannot find symbol/);
});

test('fixerChecksUncheckedWritesAtTheEnd', async () => {
  const s = fixing([writeAt(WIDGET)], [{ passed: true, summary: 'ok' }], { maxTurns: 1 });
  assert.equal((await s.run()).passed, true);
});

test('fixerStopsAtTwelveTurns', async () => {
  const s = fixing([checks], []);
  const result = await s.run();
  assert.equal(result.passed, false);
  assert.equal(s.ai.requests.length, 12);
});

test('requestedFileNeedsApproval', async () => {
  const OTHER = `${JAVA}/Other.java`;
  const ask = call('request_file', { path: OTHER, action: 'create', reason: 'needed' });
  const giveUp = call('give_up', { reason: 'x' });
  const refused = fixing([ask, writeAt(OTHER), giveUp], [], { approveFile: async () => false });
  await refused.run();
  assert.match(refused.seen[0], /refused/);
  assert.match(refused.seen[1], /not in the approved plan/);
  const allowed = fixing([ask, writeAt(OTHER), giveUp], []);
  await allowed.run();
  assert.deepEqual(allowed.workspace.changed(), [OTHER]);
});

test('requestedFileStillObeysPlanRules', async () => {
  let asked = 0;
  const s = fixing([call('request_file', { path: 'backend/pom.xml', action: 'edit', reason: 'dep' }), call('give_up', { reason: 'x' })], [], { approveFile: async () => (asked++, true) });
  const result = await s.run();
  assert.equal(asked, 0);
  assert.equal(result.passed, false);
  assert.match(result.reason, /x/);
});

const pass = { passed: true, summary: 'ok' };
const widgetPlan = planOf(entry(WIDGET, 'edit'), entry(CATEGORY));
const planning = [call('read_file', { path: WIDGET }), call('submit_plan', widgetPlan), call('submit_plan', widgetPlan)];
const turnsForRun = [...planning, writing('class Widget { int changed; }'), writing('class Category {}')];

function scaffold({ turns = turnsForRun, checks = [pass, pass], answers = ['y', 'y'], ...extra } = {}) {
  const project = fakeProject();
  const widget = () => readFileSync(path.join(project, WIDGET), 'utf8');
  const original = widget();
  const ai = fakeAI(...turns);
  const asked = [];
  const run = () => runScaffold({
    ai, project, ticket: 't', log, requireClean: () => {}, signals: new EventEmitter(),
    ask: async (q) => (asked.push(q), answers.shift()),
    check: async () => checks.shift() ?? failure,
    ...extra,
  });
  return { project, ai, asked, run, untouched: () => widget() === original && !existsSync(path.join(project, CATEGORY)) };
}

test('passingRunKeepsTheChanges', async () => {
  const s = scaffold();
  const result = await s.run();
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.changed, [WIDGET, CATEGORY]);
  assert.equal(s.untouched(), false);
});

test('rejectedPlanWritesNothing', async () => {
  const s = scaffold({ answers: ['n'] });
  assert.equal((await s.run()).status, 'rejected');
  assert.ok(s.untouched());
  assert.equal(s.ai.requests.length, planning.length);
});

test('noTerminalMeansNo', async () => {
  const s = scaffold({ answers: [] });
  assert.equal((await s.run()).status, 'rejected');
  assert.ok(s.untouched());
});

test('changeRequestsGoBackToThePlanner', async () => {
  const s = scaffold({ turns: [...planning, ...turnsForRun], answers: ['smaller please', 'y', 'y'] });
  assert.equal((await s.run()).status, 'passed');
  assert.match(s.ai.requests[planning.length].messages[0].content, /smaller please/);
});

test('failedRunRestoresTheProject', async () => {
  const s = scaffold({ turns: [...turnsForRun, call('give_up', { reason: 'stuck' })], checks: [pass, failure] });
  const result = await s.run();
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /stuck/);
  assert.ok(s.untouched());
  assert.ok(result.rejectedAttempt[CATEGORY]);
});

test('anErrorMidBuildRestoresTheProject', async () => {
  const s = scaffold({ turns: [...turnsForRun.slice(0, planning.length + 1), new Error('API down')], checks: [pass] });
  const result = await s.run();
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /API down/);
  assert.ok(s.untouched());
});

test('interruptRestoresTheProject', async () => {
  const signals = new EventEmitter();
  const exits = [];
  let s;
  let restoredAtExit;
  const checks = [pass];
  s = scaffold({
    signals,
    exit: (code) => { exits.push(code); restoredAtExit = s.untouched(); },
    check: async () => { if (checks.shift()) return pass; signals.emit('SIGINT'); return pass; },
  });
  await s.run();
  assert.deepEqual(exits, [130]);
  assert.equal(restoredAtExit, true);
  assert.equal(signals.listenerCount('SIGINT'), 0);
});

test('brokenBaselineStopsBeforePlanning', async () => {
  const s = scaffold({ checks: [failure] });
  const result = await s.run();
  assert.equal(result.status, 'failed');
  assert.match(result.detail, /before/);
  assert.equal(s.ai.requests.length, 0);
});

test('planOnlyWritesNothing', async () => {
  const saved = [];
  const s = scaffold({ planOnly: true, onPlan: (plan) => saved.push(plan) });
  assert.equal((await s.run()).status, 'planned');
  assert.ok(s.untouched());
  assert.equal(s.asked.length, 0);
  assert.deepEqual(saved, [widgetPlan]);
});

test('savedPlanIsCheckedAndStillNeedsApproval', async () => {
  const bad = scaffold({ plan: planOf(entry('backend/pom.xml', 'edit')) });
  assert.equal((await bad.run()).status, 'failed');
  const good = scaffold({ plan: widgetPlan, turns: turnsForRun.slice(planning.length) });
  assert.equal((await good.run()).status, 'passed');
  assert.equal(good.asked.length, 2); // the plan, then the finished changes
});

test('mockModelDrivesAWholeRunWithOneFix', async () => {
  const s = scaffold({ turns: [{}] });
  const ai = createAI({ provider: 'mock', mockModel: createMockModel() });
  const checks = [pass, failure, pass];
  const result = await runScaffold({ ai, project: s.project, ticket: 'demo', log, requireClean: () => {}, signals: new EventEmitter(), ask: async () => 'y', check: async () => checks.shift() });
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.changed, [MOCK_FILE]);
});

test('aPassingBuildIsKeptOnlyWhenTheChangesAreApproved', async () => {
  const kept = scaffold();
  assert.equal((await kept.run()).status, 'passed');
  assert.match(kept.asked.at(-1), /Keep these changes/);
  const dropped = scaffold({ answers: ['y', 'n'] });
  const result = await dropped.run();
  assert.equal(result.status, 'rejected');
  assert.ok(Object.keys(result.rejectedAttempt).length > 0);
  for (const file of Object.keys(result.rejectedAttempt)) assert.match(dropped.asked.at(-1), new RegExp(file.replace(/[.]/g, '\\.')));
});
