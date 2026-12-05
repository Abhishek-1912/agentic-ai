// The only step that uses the model: repair what the checks found after types.ts was updated.
import { createChat, toolResult } from '../../shared/chat.js';
import { charBudget, showFiles } from '../../shared/context.js';
import { clip } from '../../shared/exec.js';
import { readTools, schema, text } from '../../shared/read-tools.js';
import { TYPES } from './workspace.js';

const tools = (reading) => [
  ...reading.definitions,
  { name: 'write_file', description: 'Rewrite one of the files you may change. Send the COMPLETE file.', parameters: schema({ path: text('File path'), content: text('The whole file') }, ['path', 'content']) },
  { name: 'run_checks', description: 'Run the type check, tests, build and URL check.', parameters: schema({}) },
  { name: 'request_file', description: 'Ask the user to let you change another existing frontend file.', parameters: schema({ path: text('File under frontend/src'), reason: text('Why it is needed') }, ['path', 'reason']) },
  { name: 'give_up', description: 'Stop if it cannot be fixed correctly.', parameters: schema({ reason: text('Why') }, ['reason']) },
];

const SYSTEM = `The Java API changed and types.ts was updated to match. Repair the React TypeScript frontend so every check passes.
Rewrite files with write_file (always the complete file), then call run_checks.
- Make the code use the new API. Do not remove features or hide data the user saw before, unless the API no longer sends it.
- Never use "any" or @ts- comments. types.ts cannot be changed.
- In tests, update fake data and expected URLs; keep every test and assertion. No new libraries.`;

/** What the model needs: everything that is not safe, and, when a URL went away, the URLs that appeared. */
function relevant(changes) {
  const moved = changes.some((c) => c.kind === 'endpoint-removed');
  return changes.filter((c) => c.severity !== 'safe' || (moved && c.kind === 'endpoint-added'));
}

const errorLines = (summary) => [...summary.matchAll(/^(?:frontend\/)?(src\/[^\s(]+)\((\d+),\d+\)/gm)].map(([, file, line]) => ({ file: `frontend/${file}`, line: Number(line) }));

export async function fixSync({ ai, project, changes, first, workspace, check, approveFile, log, usage, maxTurns = 10 }) {
  const reading = readTools(project);
  const budget = charBudget(ai);
  const rewritten = new Set();
  let latest = first;
  const editable = () => workspace.entries().map((e) => e.path).filter((file) => file !== TYPES);
  const opening = () => [
    `API changes:\n${clip(relevant(changes).map((c) => `- ${c.text}`).join('\n'), Math.min(2000, budget * 0.1))}`,
    `Checks:\n${clip(latest.summary, Math.min(4000, budget * 0.13))}`,
    `Updated types (read only):\n${showFiles(project, [TYPES], budget * 0.12)}`,
    `Files you may change:\n${showFiles(project, editable(), budget * 0.35, errorLines(latest.summary), rewritten) || '(none yet; use request_file)'}`,
    'If a file is shown with lines omitted, read it before you rewrite it.',
  ].join('\n\n');
  const messages = [{ role: 'user', content: opening() }];
  const turn = createChat(ai, log, usage);
  let unchecked = false;
  const end = (passed, reason) => ({ passed, reason });

  async function checkAll() {
    unchecked = false;
    latest = await check();
    // A file that now has an error may be changed too.
    for (const file of latest.files) workspace.addFile({ path: file, action: 'edit' });
    return latest;
  }

  const run = {
    read_file: (args) => reading.read_file(args),
    list_files: (args) => reading.list_files(args),
    write_file({ path: file, content }) {
      const problems = workspace.write(file, content);
      if (problems.length) return { content: `Rejected, nothing was written:\n- ${problems.join('\n- ')}`, isError: true };
      unchecked = true;
      // Under a token limit, don't send the old copy too. Without one, history is left alone.
      if (budget !== Infinity) {
        rewritten.add(file);
        messages[0] = { role: 'user', content: opening() };
      }
      return { content: `Wrote ${file}. Call run_checks when ready.` };
    },
    async run_checks() {
      const result = await checkAll();
      return { content: clip(result.summary, 1800), passed: result.passed };
    },
    async request_file({ path: file, reason }) {
      if (editable().includes(file)) return { content: `${file} is already in the list.` };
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
