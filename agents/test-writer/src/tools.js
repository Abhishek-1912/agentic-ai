// The tools the model can call. Every call goes through the guardrails first.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { assertWritable, checkTestContent, resolveInside } from './guardrails.js';
import { buildCommand, runCommand, summarize, summarizeTypecheck, typecheckCommand } from './runner.js';

const MAX_FILE_CHARS = 8000;
const MAX_ENTRIES = 80;
const text = (description) => ({ type: 'string', description });
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

export const TOOL_DEFINITIONS = [
  { name: 'list_files', description: 'List files under a folder of the project.', parameters: schema({ dir: text('Relative folder, e.g. backend/src/main/java') }, ['dir']) },
  { name: 'read_file', description: 'Read one project file.', parameters: schema({ path: text('Relative file path') }, ['path']) },
  { name: 'write_file', description: 'Create or replace the test file. Send the COMPLETE file.', parameters: schema({ path: text('Must be the test file path given in the task'), content: text('Full file content') }, ['path', 'content']) },
  { name: 'run_tests', description: 'Compile and run your test file. Returns PASSED or the failures.', parameters: schema({}) },
  { name: 'give_up', description: 'Stop if no correct passing test is possible, e.g. the production code has a bug.', parameters: schema({ reason: text('What is wrong') }, ['reason']) },
];

export function createToolbox({ project, target, execute = runCommand }) {
  const state = { written: null, lastRun: null };

  const tools = {
    list_files({ dir }) {
      const { full, relative } = resolveInside(project, dir || '.');
      const found = [];
      const walk = (folder, prefix) => {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
          if (found.length >= MAX_ENTRIES) return;
          if (/^(\.|node_modules$|target$|dist$)/.test(entry.name)) continue;
          const name = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) walk(path.join(folder, entry.name), name);
          else found.push(name);
        }
      };
      walk(full, relative === '.' ? '' : relative);
      return { content: found.join('\n') || '(empty)' };
    },

    read_file({ path: requested }) {
      const { full, relative } = resolveInside(project, requested);
      if (!existsSync(full) || !statSync(full).isFile()) return { content: `No such file: ${relative}`, isError: true };
      const body = readFileSync(full, 'utf8');
      return { content: body.length > MAX_FILE_CHARS ? `${body.slice(0, MAX_FILE_CHARS)}\n…(truncated)` : body };
    },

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
