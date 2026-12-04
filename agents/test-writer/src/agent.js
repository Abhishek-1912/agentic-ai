// The agent loop: ask the model → run the tools it picked → feed results back → repeat
// until the tests are green, the model gives up, or the iteration limit is reached.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BadModelOutputError, ContextTooLargeError } from '../../shared/ai.js';
import { compact } from './history.js';
import { systemPrompt, taskPrompt } from './prompt.js';
import { sourceFiles } from './targets.js';
import { createToolbox } from './tools.js';

export function snapshot(project) {
  const entries = sourceFiles(project).map((f) => [f, createHash('sha256').update(readFileSync(path.join(project, f))).digest('hex')]);
  return JSON.stringify(entries);
}

export async function runAgent({ ai, project, target, log, maxIterations = 10, execute }) {
  const testFile = path.join(project, target.testPath);
  const original = existsSync(testFile) ? readFileSync(testFile, 'utf8') : null;
  const productionBefore = snapshot(project);
  const toolbox = createToolbox({ project, target, execute });
  const system = systemPrompt(target);
  const messages = [{ role: 'user', content: taskPrompt(project, target, sourceFiles(project)) }];
  const usage = { input: 0, output: 0 };
  let budget = ai.maxInputTokens;
  let outcome = { status: 'max_iterations', detail: `No green run within ${maxIterations} iterations.` };
  let iteration = 0;

  log('start', { target: target.sourcePath, testFile: target.testPath, provider: `${ai.provider} (${ai.model})`, maxIterations });

  try {
    loop: while (iteration < maxIterations) {
      iteration++;
      log('iteration', { iteration, maxIterations });

      let response;
      try {
        response = await ai.chat({ system, messages: compact(messages, budget), tools: toolbox.definitions });
      } catch (error) {
        if (error instanceof ContextTooLargeError && budget > 1500 && budget !== Infinity) {
          budget = Math.floor(budget * 0.7);
          log('note', { text: `Request too large; compacting history to ~${budget} tokens.` });
          continue;
        }
        if (error instanceof BadModelOutputError) {
          log('note', { text: error.message });
          messages.push({ role: 'user', content: error.message });
          continue;
        }
        throw error;
      }

      usage.input += response.usage.input;
      usage.output += response.usage.output;
      log('model', { text: response.text, tools: response.toolCalls.map((c) => c.name), usage: response.usage });
      messages.push(response.message);

      if (response.toolCalls.length === 0) {
        messages.push({ role: 'user', content: 'You are not done. Use a tool: write_file, then run_tests (or give_up).' });
        continue;
      }

      let finished = null;
      for (const call of response.toolCalls) {
        const result = finished ? { content: 'Skipped: the run already finished.' } : await toolbox.call(call);
        log('tool', { name: call.name, args: call.args, result: result.content, isError: !!result.isError, passed: result.passed });
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: result.content, isError: !!result.isError });
        // The harness decides success from the real test run, never from what the model claims.
        if (result.passed) finished = { status: 'passed', detail: `${result.testsRun} test(s) green.` };
        if (result.gaveUp) finished = { status: 'gave_up', detail: result.gaveUp };
      }
      if (finished) {
        outcome = finished;
        break loop;
      }
    }
  } catch (error) {
    outcome = { status: 'error', detail: error.message };
  }

  // A failed attempt must not leave a broken test in the project.
  let rejectedAttempt = null;
  if (outcome.status !== 'passed' && toolbox.state.written) {
    rejectedAttempt = toolbox.state.written;
    if (original === null) rmSync(testFile, { force: true });
    else writeFileSync(testFile, original);
  }

  const productionUnchanged = snapshot(project) === productionBefore;
  const result = { ...outcome, iterations: iteration, usage, productionUnchanged, rejectedAttempt };
  log('end', { ...result, rejectedAttempt: undefined, testFile: target.testPath });
  return result;
}
