// The tools the model can call. Every call goes through the guardrails first.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readTools, schema, text } from '../../shared/read-tools.js';
import { assertWritable, checkTestContent } from './guardrails.js';
import { buildCommand, runCommand, summarize, summarizeTypecheck, typecheckCommand } from './runner.js';

export const TOOL_DEFINITIONS = [
  ...readTools('.').definitions,
  { name: 'write_file', description: 'Create or replace the test file. Send the COMPLETE file.', parameters: schema({ path: text('Must be the test file path given in the task'), content: text('Full file content') }, ['path', 'content']) },
  { name: 'run_tests', description: 'Compile and run your test file. Returns PASSED or the failures.', parameters: schema({}) },
  { name: 'give_up', description: 'Stop if no correct passing test is possible, e.g. the production code has a bug.', parameters: schema({ reason: text('What is wrong') }, ['reason']) },
];

export function createToolbox({ project, target, execute = runCommand }) {
  const state = { written: null, lastRun: null };

  const reading = readTools(project);

  const tools = {
    list_files: reading.list_files,
    read_file: reading.read_file,

    write_file({ path: requested, content }) {
      const { full, relative } = assertWritable(project, requested, target);
      if (typeof content !== 'string') return { content: 'content must be a string.', isError: true };
      const problems = checkTestContent(target.kind, content);
      if (problems.length) return { content: `Rejected, nothing was written:\n- ${problems.join('\n- ')}`, isError: true };
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, content.endsWith('\n') ? content : `${content}\n`);
      state.written = content;
      state.lastRun = null; // a new version has to be run again
      return { content: `Wrote ${relative} (${content.split('\n').length} lines). Now call run_tests.` };
    },

    async run_tests() {
      if (!state.written) return { content: 'Write the test file first.', isError: true };
      let result = summarize(target, await execute(buildCommand(project, target)), project);
      if (result.passed && target.kind === 'react') {
        const typeErrors = summarizeTypecheck(await execute(typecheckCommand(project, target)));
        if (typeErrors) result = { ...result, passed: false, summary: typeErrors };
      }
      state.lastRun = result;
      return { content: result.summary, passed: result.passed, testsRun: result.testsRun };
    },

    give_up({ reason }) {
      return { content: 'Stopping.', gaveUp: String(reason || 'no reason given') };
    },
  };

  return {
    state,
    definitions: TOOL_DEFINITIONS,
    async call({ name, args, argsError }) {
      if (argsError) return { content: argsError, isError: true };
      if (!Object.hasOwn(tools, name)) return { content: `Unknown tool "${name}".`, isError: true };
      try {
        return await tools[name](args || {});
      } catch (error) {
        // Errors go back to the model so it can correct itself.
        return { content: error.message, isError: true };
      }
    },
  };
}
