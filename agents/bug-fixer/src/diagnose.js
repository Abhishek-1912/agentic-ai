// Step 1: the model reads (never writes) and says what is wrong, which files to change and where the new test goes.
import path from 'node:path';
import { clip } from '../../shared/exec.js';
import { createChat, toolResult } from '../../shared/chat.js';
import { posix, walk } from '../../shared/paths.js';
import { readTools, schema, text } from '../../shared/read-tools.js';
import { MAX_SOURCES, validateDiagnosis } from './rules.js';
import { snippets } from './trace.js';

const SUBMIT = {
  name: 'submit_diagnosis',
  description: 'Submit the finished diagnosis.',
  parameters: schema(
    {
      cause: text('Why it fails, in a few sentences'),
      evidence: { type: 'array', items: schema({ file: text('Relative path'), line: { type: 'integer' } }, ['file', 'line']) },
      files: { type: 'array', items: { type: 'string' }, description: `1 to ${MAX_SOURCES} existing source files to change` },
      test: text('Path of the NEW test file that will reproduce the bug'),
    },
    ['cause', 'files', 'test'],
  ),
};

const SYSTEM = `You find the cause of one bug in a Spring Boot (backend/) + React TypeScript (frontend/) project. You do not change anything.
Read the code that matters, then call submit_diagnosis.
- Fix the cause, not the line that happened to throw.
- "files": only existing source files that must change.
- "test": a new file, backend/src/test/java/<package>/<Name>BugTest.java or frontend/src/__tests__/<Name>Bug.test.tsx.`;

const tidy = ({ cause, evidence = [], files, test }) => ({ cause, evidence: Array.isArray(evidence) ? evidence : [], files, test });

function inText(reply) {
  try {
    const found = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
    return Array.isArray(found.files) ? found : null;
  } catch {
    return null;
  }
}

export async function diagnose({ ai, project, error, trace, previous, feedback, log, maxTurns = 8, usage }) {
  const reading = readTools(project);
  const files = ['backend/src', 'frontend/src'].flatMap((dir) => walk(path.join(project, dir))).map((f) => posix(path.relative(project, f))).sort();
  const messages = [{
    role: 'user',
    content: [
      `Error:\n${error}`,
      trace.locations.length ? `Project lines named in the error:\n${snippets(project, trace.locations)}` : 'No project file appears in the error; search with the read tools.',
      `Project files:\n${clip(files.join('\n'), 3500)}`,
      previous && `Your previous diagnosis:\n${JSON.stringify(previous)}\nThe user says: ${feedback}`,
    ].filter(Boolean).join('\n\n'),
  }];
  const turn = createChat(ai, log, usage);
  const rejection = (problems) => `Not accepted:\n- ${problems.join('\n- ')}`;

  for (let n = 1; n <= maxTurns; n++) {
    log('step', { text: `diagnosing, turn ${n}/${maxTurns}` });
    const response = await turn({ system: SYSTEM, messages, tools: [...reading.definitions, SUBMIT] });
    if (!response) continue;
    if (response.toolCalls.length === 0) {
      const written = inText(response.text);
      const problems = written ? validateDiagnosis(project, written) : [];
      if (written && problems.length === 0) return tidy(written);
      messages.push({ role: 'user', content: written ? rejection(problems) : 'Call a tool. When ready, call submit_diagnosis.' });
    }
    for (const call of response.toolCalls) {
      let result;
      try {
        if (call.argsError) result = { content: call.argsError, isError: true };
        else if (call.name === 'submit_diagnosis') {
          const problems = validateDiagnosis(project, call.args);
          if (problems.length === 0) return tidy(call.args);
          result = { content: rejection(problems), isError: true };
        } else if (call.name === 'read_file' || call.name === 'list_files') result = reading[call.name](call.args ?? {});
        else result = { content: `Unknown tool "${call.name}".`, isError: true };
      } catch (problem) {
        result = { content: problem.message, isError: true };
      }
      log('tool', { name: call.name, args: call.args, result: result.content, isError: !!result.isError });
      messages.push(toolResult(call, result));
    }
  }
  throw new Error(`No usable diagnosis after ${maxTurns} turns.`);
}
