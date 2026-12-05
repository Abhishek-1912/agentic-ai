// Step 4: change the source until the new test and every other check passes.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createChat, toolResult } from '../../shared/chat.js';
import { clip } from '../../shared/exec.js';
import { readTools, schema, text } from '../../shared/read-tools.js';

const tools = (reading) => [
  ...reading.definitions,
  { name: 'write_file', description: 'Rewrite one of the files you may change. Send the COMPLETE file.', parameters: schema({ path: text('File path'), content: text('The whole file') }, ['path', 'content']) },
  { name: 'run_checks', description: 'Run the new test, then every check.', parameters: schema({}) },
  { name: 'request_file', description: 'Ask the user to let you change another source file.', parameters: schema({ path: text('Existing source file'), reason: text('Why it is needed') }, ['path', 'reason']) },
  { name: 'give_up', description: 'Stop if the bug cannot be fixed correctly.', parameters: schema({ reason: text('Why') }, ['reason']) },
];

const SYSTEM = `You fix one bug in a Spring Boot + React TypeScript project. A new test reproduces it.
Rewrite the source with write_file (always the complete file), then call run_checks.
- Fix the cause. Do not special-case the test, remove features or change unrelated behaviour.
- The new test is frozen and existing tests cannot be changed.
- If another source file truly must change, use request_file. No new libraries.`;

export async function fixBug({ ai, project, error, diagnosis, failure, workspace, runTest, runChecks, approveFile, log, maxTurns = 8, usage }) {
  const reading = readTools(project);
  const show = (file) => `--- ${file}\n${clip(readFileSync(path.join(project, file), 'utf8'), 3500)}`;
  const messages = [{
    role: 'user',
    content: [`Error:\n${error}`, `Cause: ${diagnosis.cause}`, `Files you may change:\n${diagnosis.files.map(show).join('\n')}`, `New test (frozen):\n${show(diagnosis.test)}`, `It fails now:\n${failure}`].join('\n\n'),
  }];
  const turn = createChat(ai, log, usage);
  let unchecked = false;
  const end = (passed, reason) => ({ passed, reason });

  async function checkAll() {
    unchecked = false;
    const single = await runTest();
    return single.passed ? runChecks() : single;
  }

  const run = {
    read_file: (args) => reading.read_file(args),
    list_files: (args) => reading.list_files(args),
    write_file({ path: file, content }) {
      const problems = workspace.write(file, content);
      if (problems.length) return { content: `Rejected, nothing was written:\n- ${problems.join('\n- ')}`, isError: true };
      unchecked = true;
      return { content: `Wrote ${file}. Call run_checks when ready.` };
    },
    async run_checks() {
      const result = await checkAll();
      return { content: result.summary, passed: result.passed };
    },
    async request_file({ path: file, reason }) {
      if (workspace.entries().some((f) => f.path === file)) return { content: `${file} is already in the list.` };
      // A trial add tells whether the file is allowed at all, before the user is bothered.
      const entry = { path: file, action: 'edit', purpose: String(reason ?? '') };
      const problems = workspace.check(entry);
      if (problems.length) return { content: problems.join('\n'), isError: true };
      if (!(await approveFile(entry))) return { content: `The user refused: ${file}.`, isError: true };
      const added = workspace.addFile(entry);
      return added.length ? { content: added.join('\n'), isError: true } : { content: `You may now change ${file}.` };
    },
    give_up: ({ reason }) => ({ content: 'Stopping.', gaveUp: String(reason ?? 'no reason given') }),
  };

  for (let n = 1; n <= maxTurns; n++) {
    log('step', { text: `fixing, turn ${n}/${maxTurns}` });
    const response = await turn({ system: SYSTEM, messages, tools: tools(reading) });
    if (!response) continue;
    if (response.toolCalls.length === 0) messages.push({ role: 'user', content: 'You are not done. Use a tool.' });

    let finished = null;
    for (const call of response.toolCalls) {
      let result;
      try {
        if (finished) result = { content: 'Skipped: the run already finished.' };
        else if (call.argsError) result = { content: call.argsError, isError: true };
        else if (!Object.hasOwn(run, call.name)) result = { content: `Unknown tool "${call.name}".`, isError: true };
        else result = await run[call.name](call.args ?? {});
      } catch (problem) {
        result = { content: problem.message, isError: true };
      }
      log('tool', { name: call.name, args: call.args, result: result.content, isError: !!result.isError, passed: result.passed });
      messages.push(toolResult(call, result));
      if (result.passed) finished = end(true, 'All checks pass.');
      if (result.gaveUp) finished = end(false, result.gaveUp);
    }
    if (finished) return finished;
  }
  if (unchecked && (await checkAll()).passed) return end(true, 'All checks pass.');
  return end(false, `Still failing after ${maxTurns} turns.`);
}
