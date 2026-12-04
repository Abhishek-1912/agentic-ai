// Step 1: the model looks around (read-only) and proposes which files to create or edit.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { posix, walk } from '../../shared/paths.js';
import { readTools, schema, text } from '../../shared/read-tools.js';
import { unlistedCallers } from './callers.js';
import { createChat, toolResult } from './chat.js';
import { MAX_FILES, validatePlan } from './plan-rules.js';

const SUBMIT = {
  name: 'submit_plan',
  description: 'Submit the finished plan. Files are built in the order given.',
  parameters: schema(
    {
      summary: text('One or two sentences'),
      files: {
        type: 'array',
        items: schema(
          { path: text('Relative file path'), action: { type: 'string', enum: ['create', 'edit'] }, purpose: text('What this file does for the ticket'), reads: { type: 'array', items: { type: 'string' }, description: 'Up to 3 files to see while writing this one' } },
          ['path', 'action', 'purpose'],
        ),
      },
    },
    ['summary', 'files'],
  ),
};

const SYSTEM = `You plan how to implement a ticket in a Spring Boot (backend/) + React TypeScript (frontend/) project. You do not write code yet.
Read only the few files you need to learn the patterns (about 6), then call submit_plan.
Plan rules:
- At most ${MAX_FILES} files, in build order: migration, entity, repository, DTOs, service, controller, then frontend types, API client, components.
- Only under backend/src/main/java, backend/src/main/resources/db/migration, backend/src/test/java, frontend/src.
- Never edit an existing migration; create the next V<number>__<name>.sql.
- No new libraries and no changes to pom.xml, package.json or config.
- Do not create new test files. Only edit existing tests that would stop compiling.
- Everything the ticket promises must be reachable through the API, including setting any new field.
- If you change a constructor, record or method signature, list EVERY file that calls it, including tests.
- Before submitting, read at least a controller, a service, a DTO, a migration and the frontend API client, so the plan follows them (for example their URL prefix).
- Every new file should have at least one "reads" entry: the most similar existing file.
- "reads" lists up to 3 files the writer must see: a similar file to copy the style from, and files it depends on (including ones planned earlier).`;

const tidy = ({ summary = '(no summary given)', files }) => ({ summary, files: files.map(({ path: p, action, purpose = '', reads = [] }) => ({ path: p, action, purpose, reads })) });

/** Some models answer with the plan as text instead of calling submit_plan. */
function planInText(reply) {
  const json = reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1);
  try {
    const found = JSON.parse(json);
    return Array.isArray(found.files) ? { summary: '(no summary given)', ...found } : null;
  } catch {
    return null;
  }
}

export async function makePlan({ ai, project, ticket, previous, feedback, log, maxTurns = 10, usage }) {
  const reading = readTools(project);
  const files = ['backend/src', 'frontend/src'].flatMap((dir) => walk(path.join(project, dir))).map((f) => posix(path.relative(project, f))).sort();
  const rules = path.join(project, 'test-rules.md');
  const task = [
    `Ticket:\n${ticket}`,
    `Project files:\n${files.join('\n')}`,
    existsSync(rules) && `Team testing rules:\n${readFileSync(rules, 'utf8')}`,
    previous && `Your previous plan:\n${JSON.stringify(previous)}`,
    feedback && `The user wants this changed:\n${feedback}`,
  ].filter(Boolean).join('\n\n');

  const messages = [{ role: 'user', content: task }];
  const turn = createChat(ai, log, usage);
  const tools = [...reading.definitions, SUBMIT];
  let filesRead = 0;
  let toldAboutCallers = false;

  /** Problems that send a plan back; an empty list means accept it. */
  function review(candidate) {
    const problems = validatePlan(project, candidate);
    if (problems.length === 0 && filesRead === 0 && candidate.files.some((f) => f.action === 'edit')) {
      problems.push('You plan to edit files but have not read any. Read them (and similar ones) with read_file first.');
    }
    if (problems.length === 0 && !toldAboutCallers) {
      const callers = unlistedCallers(project, candidate);
      toldAboutCallers = callers.length > 0;
      problems.push(...callers.map((c) => `${c.file} constructs ${c.uses}. Add it to the plan if the constructor changes; otherwise submit the same plan again.`));
    }
    return problems;
  }
  const rejection = (problems) => `The plan breaks these rules. Fix and submit again:\n- ${problems.join('\n- ')}`;

  for (let i = 1; i <= maxTurns; i++) {
    log('step', { text: `planning, turn ${i}/${maxTurns}` });
    const response = await turn({ system: SYSTEM, messages, tools });
    if (!response) continue;
    if (response.toolCalls.length === 0) {
      const written = planInText(response.text);
      const problems = written ? review(written) : [];
      if (written && problems.length === 0) return tidy(written);
      messages.push({ role: 'user', content: written ? rejection(problems) : 'Call a tool. When ready, call submit_plan.' });
    }

    for (const call of response.toolCalls) {
      let result;
      try {
        if (call.argsError) result = { content: call.argsError, isError: true };
        else if (call.name === 'submit_plan') {
          const problems = review(call.args);
          if (problems.length === 0) return tidy(call.args);
          result = { content: rejection(problems), isError: true };
        } else if (call.name === 'read_file' || call.name === 'list_files') {
          result = reading[call.name](call.args);
          if (call.name === 'read_file' && !result.isError) filesRead++;
        }
        else result = { content: `Unknown tool "${call.name}".`, isError: true };
      } catch (error) {
        result = { content: error.message, isError: true };
      }
      log('tool', { name: call.name, args: call.args, result: result.content, isError: !!result.isError });
      messages.push(toolResult(call, result));
    }
    if (i >= maxTurns - 2) messages.push({ role: 'user', content: 'Time is nearly up: call submit_plan now.' });
  }
  throw new Error(`No valid plan after ${maxTurns} turns.`);
}
