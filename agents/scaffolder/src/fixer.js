// Step 5: the checks failed; let the model investigate and rewrite planned files until they pass.
import { readTools, schema, text } from '../../shared/read-tools.js';
import { planList } from './builder.js';
import { createChat, toolResult } from './chat.js';
import { validateExtraEntry } from './plan-rules.js';

const tools = (reading) => [
  ...reading.definitions,
  { name: 'write_file', description: 'Rewrite a file from the plan. Send the COMPLETE file.', parameters: schema({ path: text('Planned file path'), content: text('The whole file') }, ['path', 'content']) },
  { name: 'run_checks', description: 'Run backend tests, frontend tests, type check and build.', parameters: schema({}) },
  { name: 'request_file', description: 'Ask the user to add a file to the plan.', parameters: schema({ path: text('Relative path'), action: { type: 'string', enum: ['create', 'edit'] }, reason: text('Why it is needed') }, ['path', 'action', 'reason']) },
  { name: 'give_up', description: 'Stop if the problem cannot be fixed correctly.', parameters: schema({ reason: text('Why') }, ['reason']) },
];

const SYSTEM = `You fix build and test failures after a feature was written in a Spring Boot + React TypeScript project.
Read the failing files, rewrite them with write_file (always the complete file), then call run_checks.
- Only files in the plan can be written. If another file truly must change, use request_file.
- Existing migrations are read-only. No new libraries.
- Never remove, skip or weaken tests, and never remove the feature to get a green build.`;

export async function fixErrors({ ai, project, ticket, plan, workspace, failure, check, approveFile, log, maxTurns = 12, usage = { input: 0, output: 0 } }) {
  const reading = readTools(project);
  const messages = [{ role: 'user', content: `Ticket:\n${ticket}\n\nFiles in the plan:\n${planList(workspace.entries())}\n\n${failure.summary}` }];
  const turn = createChat(ai, log, usage);
  let unchecked = false;
  let turns = 0;
  const end = (passed, reason) => ({ passed, reason, turns, usage });

  const run = {
    read_file: (args) => reading.read_file(args),
    list_files: (args) => reading.list_files(args),
    write_file({ path, content }) {
      const problems = workspace.write(path, content);
      if (problems.length) return { content: `Rejected, nothing was written:\n- ${problems.join('\n- ')}`, isError: true };
      unchecked = true;
      return { content: `Wrote ${path}. Call run_checks when ready.` };
    },
    async run_checks() {
      const result = await check();
      unchecked = false;
      return { content: result.summary, passed: result.passed };
    },
    async request_file({ path, action, reason }) {
      if (workspace.entries().some((f) => f.path === path)) return { content: `${path} is already in the plan.` };
      const entry = { path, action, purpose: String(reason ?? ''), reads: [] };
      const problems = validateExtraEntry(project, entry);
      if (problems.length) return { content: problems.join('\n'), isError: true };
      if (!(await approveFile(entry))) return { content: `The user refused to add ${path}.`, isError: true };
      const added = workspace.addFile(entry);
      return added.length ? { content: added.join('\n'), isError: true } : { content: `${path} was added to the plan.` };
    },
    give_up: ({ reason }) => ({ content: 'Stopping.', gaveUp: String(reason ?? 'no reason given') }),
  };

  while (turns < maxTurns) {
    turns++;
    log('step', { text: `fixing, turn ${turns}/${maxTurns}` });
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
      } catch (error) {
        result = { content: error.message, isError: true };
      }
      log('tool', { name: call.name, args: call.args, result: result.content, isError: !!result.isError, passed: result.passed });
      messages.push(toolResult(call, result));
      if (result.passed) finished = end(true, 'All checks pass.');
      if (result.gaveUp) finished = end(false, result.gaveUp);
    }
    if (finished) return finished;
  }
  if (unchecked && (await check()).passed) return end(true, 'All checks pass.');
  return end(false, `Still failing after ${maxTurns} turns.`);
}
