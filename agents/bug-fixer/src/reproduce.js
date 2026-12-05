// Step 2: one new test that fails because of the bug. Nothing else is written until it does.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createChat, toolResult } from '../../shared/chat.js';
import { classMap } from '../../shared/class-map.js';
import { countAssertions, countTests } from '../../shared/content.js';
import { cleanOutput, clip, summarizeMaven, summarizeVitest } from '../../shared/exec.js';
import { isTestFile, posix, walk } from '../../shared/paths.js';
import { schema, text } from '../../shared/read-tools.js';
import { buildCommand, typecheckCommand } from '../../shared/single-test.js';
import { charBudget, showFiles, trimError } from '../../shared/context.js';
import { testTarget } from './rules.js';

const ATTEMPTS = 3;
const MAX_TURNS = 6;

const WRITE = { name: 'write_test', description: 'Write the complete new test file. It will be run immediately.', parameters: schema({ content: text('The whole test file') }, ['content']) };

const SYSTEM = `You write ONE new test that reproduces a bug in a Spring Boot (JUnit 5, Mockito, AssertJ) + React TypeScript (Vitest, Testing Library) project.
- The test asserts the CORRECT behaviour, so it fails now and will pass once the bug is fixed.
- It must fail for the same reason as the error shown, not because of a mistake in the test.
- Follow the style of the example test. TypeScript is strict. Use only libraries the project has.
- Never skip or disable it.
Call write_test with the complete file.`;

export function summarizeRun(target, run, project = '') {
  const clean = cleanOutput(run.output, project);
  const result = target.kind === 'java' ? summarizeMaven(clean) : summarizeVitest(clean);
  return { ...result, clean, passed: run.exitCode === 0 && result.testsRun > 0 && result.skipped === 0 && !run.timedOut };
}

/** Only what the failure itself says. Test names, source excerpts and log lines also mention exceptions. */
function failureText(target, output) {
  const lines = output.split('\n');
  if (target.kind === 'react') return lines.filter((l) => /^(?:Caused by: |Serialized Error: )?[\w.$]*(?:Error|Exception)\b/.test(l)).join('\n');
  const found = [];
  lines.forEach((line, i) => {
    if (!/<<< (FAILURE|ERROR)!/.test(line)) return;
    for (let n = i + 1; n < lines.length && !lines[n].startsWith('['); n++) if (!/^\s*at /.test(lines[n])) found.push(lines[n]);
  });
  return found.join('\n');
}

export function judge(target, run, trace, project = '') {
  const result = summarizeRun(target, run, project);
  const no = (why) => ({ reproduced: false, why: `${why}\n${clip(result.details, 1800)}` });
  if (run.timedOut) return no('The test run timed out.');
  if (result.testsRun === 0) return no('The test did not compile or run.');
  if (result.skipped > 0) return no('The test was skipped.');
  if (run.exitCode === 0) return no('The test passes, so it does not show the bug.');
  if (trace.exception && !failureText(target, result.clean).includes(trace.exception)) return no(`The test fails for a different reason: the failure is not a ${trace.exception}.`);
  return { reproduced: true, why: clip(result.details, 1800) };
}

function exampleTest(project, target) {
  const root = path.join(project, target.kind === 'java' ? 'backend/src/test' : 'frontend/src');
  const found = walk(root)
    .map((full) => ({ full, file: posix(path.relative(project, full)) }))
    .filter(({ file }) => isTestFile(file) && file !== target.testPath && /\.(java|tsx?)$/.test(file))
    .sort((a, b) => statSync(a.full).size - statSync(b.full).size)
    .find(({ full }) => statSync(full).size > 200) ?? null;
  return found && `Example test (${found.file}):\n${clip(readFileSync(found.full, 'utf8'), 1500)}`;
}

function typeErrorInTest(target, run) {
  const relative = target.testPath.slice(`${target.moduleDir}/`.length);
  return cleanOutput(run.output).split('\n').filter((line) => line.startsWith(`${relative}(`)).join('\n');
}

/** Without this the model guesses how classes it was not shown are declared, and the test does not compile. */
function javaClasses(project, budget, relevantTo) {
  const list = classMap(project, { maxChars: Math.min(5000, budget * 0.2), relevantTo });
  return list && `Project classes (full name: how it is declared and constructed). Use these packages and constructors. A record component is read as name(), not getName():\n${list}`;
}

export async function reproduce({ ai, project, error, trace, diagnosis, workspace, execute, log, usage, previousTest, feedback }) {
  const target = testTarget(diagnosis.test);
  const budget = charBudget(ai);
  const java = target.kind === 'java';
  // The class list takes some of the room the sources would otherwise get.
  const sources = showFiles(project, diagnosis.files, budget * (java ? 0.25 : 0.35), [...trace.locations, ...diagnosis.evidence]);
  const classes = java && javaClasses(project, budget, `${error}\n${sources}`);
  // After a comment from the user, the accepted test replaces the example: it already compiles and fails correctly.
  const earlier = previousTest
    ? `Your previous test, which already failed for the right reason:\n${clip(previousTest, Math.min(8000, budget * 0.15))}\n\nThe user commented on it: ${clip(feedback ?? '', 500)}\nKeep what works and change only what the comment needs.`
    : exampleTest(project, target);
  const messages = [{
    role: 'user',
    content: [`Error:\n${trimError(error, Math.min(6000, budget * 0.12))}`, `Cause: ${clip(diagnosis.cause, 600)}`, `Source with the bug:\n${sources}`, classes, earlier, `Write the new test file: ${diagnosis.test}`].filter(Boolean).join('\n\n'),
  }];
  const turn = createChat(ai, log, usage);
  let attempts = 0;
  let failure = 'The model never wrote a test.';

  async function attempt(content) {
    const code = String(content ?? '');
    if (countTests(target.kind, code) === 0 || countAssertions(target.kind, code) === 0) return { why: 'The file needs at least one test with an assertion.' };
    const refused = workspace.write(diagnosis.test, code);
    if (refused.length) return { why: refused.join('\n') };
    const verdict = judge(target, await execute(buildCommand(project, target)), trace, project);
    if (!verdict.reproduced || target.kind !== 'react') return verdict;
    // The test is frozen during the fix, so its own type errors must be caught now.
    const errors = typeErrorInTest(target, await execute(typecheckCommand(project, target)));
    return errors ? { reproduced: false, why: `The test has a type error:\n${clip(errors, 1200)}` } : verdict;
  }

  for (let n = 1; n <= MAX_TURNS && attempts < ATTEMPTS; n++) {
    log('step', { text: `reproducing, attempt ${attempts + 1}/${ATTEMPTS}` });
    const response = await turn({ system: SYSTEM, messages, tools: [WRITE] });
    if (!response) continue;
    if (response.toolCalls.length === 0) messages.push({ role: 'user', content: 'Call write_test with the complete file.' });
    for (const call of response.toolCalls) {
      let verdict = { why: call.argsError ?? `Unknown tool "${call.name}".` };
      if (call.name === 'write_test' && !call.argsError && attempts < ATTEMPTS) {
        attempts++;
        verdict = await attempt(call.args.content);
        failure = verdict.why;
      }
      const result = verdict.reproduced ? { content: 'Reproduced.' } : { content: `Not reproduced: ${verdict.why}`, isError: true };
      log('tool', { name: call.name, args: { path: diagnosis.test }, result: result.content, isError: !!result.isError });
      messages.push(toolResult(call, result));
      if (verdict.reproduced) return { reproduced: true, failure: verdict.why };
    }
  }
  return { reproduced: false, failure };
}
