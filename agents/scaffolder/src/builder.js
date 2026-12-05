// Step 3: write the approved files one at a time, each in a fresh, small conversation.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ContextTooLargeError } from '../../shared/ai.js';
import { clip } from '../../shared/exec.js';
import { estimateTokens } from '../../shared/history.js';
import { resolveInside } from '../../shared/paths.js';
import { schema, text } from '../../shared/read-tools.js';
import { createChat, toolResult } from './chat.js';
import { classMap } from '../../shared/class-map.js';

const ATTEMPTS = 3;
const EXAMPLE_SIZES = [4000, 2000];

const WRITE = { name: 'write_file', description: 'Write the complete content of the current file.', parameters: schema({ content: text('The whole file') }, ['content']) };

const SYSTEM = `You write ONE file of an approved plan in a Spring Boot 3 (Java 17, JPA, Flyway, H2) + React 19 TypeScript project.
- Call write_file once with the complete file.
- When editing, keep all existing behaviour and change only what the ticket needs.
- Copy the style of the example files: packages, naming, records for DTOs, constructor injection, exception types.
- Import project classes only by the full names listed under "Project classes", or from files the plan creates. Never invent a class or package.
- Use only libraries the project already has. The frontend has no router. TypeScript is strict and rejects unused imports and variables.
- In existing tests, only adapt to new signatures; never remove or weaken a test.
- The database is H2 and existing data must stay valid.`;

export function planList(entries) {
  return entries.map((f) => `- ${f.action} ${f.path}: ${f.purpose}`).join('\n');
}

function fileBlock(project, file, max = Infinity) {
  const full = resolveInside(project, file).full;
  if (!existsSync(full)) return `--- ${file} (does not exist yet)`;
  return `--- ${file}\n${clip(readFileSync(full, 'utf8'), max)}`;
}

function request(project, ticket, plan, entry, reads, size, namesOnly) {
  const classes = entry.path.endsWith('.java') && classMap(project, { exclude: entry.path, namesOnly });
  return [
    `Ticket:\n${ticket}`,
    `Approved plan: ${plan.summary}\n${planList(plan.files)}`,
    classes && `Project classes that exist now (full name: how it is declared and constructed):\n${classes}`,
    reads.length > 0 && `Example and related files:\n${reads.map((r) => fileBlock(project, r, size)).join('\n')}`,
    entry.action === 'edit' && `Current content of the file to edit:\n${fileBlock(project, entry.path)}`,
    `Now ${entry.action} this file: ${entry.path}\nPurpose: ${entry.purpose}`,
  ].filter(Boolean).join('\n\n');
}

export async function buildFiles({ ai, project, ticket, plan, workspace, log, usage = { input: 0, output: 0 } }) {
  for (const [index, entry] of plan.files.entries()) {
    log('step', { text: `file ${index + 1}/${plan.files.length}: ${entry.action} ${entry.path}` });
    const reads = (entry.reads ?? []).filter((r) => r !== entry.path);
    // From the fullest request to the smallest: long examples, short examples, fewer of them, then class names only.
    const variants = [...EXAMPLE_SIZES.map((size) => [reads, size]), ...reads.map((_, i) => [reads.slice(0, reads.length - 1 - i), EXAMPLE_SIZES.at(-1)]), [[], EXAMPLE_SIZES.at(-1), true]];
    const build = ([some, size, namesOnly]) => [{ role: 'user', content: request(project, ticket, plan, entry, some, size, namesOnly) }];
    let variant = 0;
    while (variant < variants.length - 1 && estimateTokens(build(variants[variant])) > ai.maxInputTokens) variant++;
    let messages = build(variants[variant]);
    const turn = createChat(ai, log, usage);
    let done = false;

    for (let attempt = 1; attempt <= ATTEMPTS && !done; attempt++) {
      let response;
      try {
        response = await turn({ system: SYSTEM, messages, tools: [WRITE] });
      } catch (error) {
        if (!(error instanceof ContextTooLargeError) || variant >= variants.length - 1) throw error;
        messages = build(variants[++variant]);
        log('note', { text: 'Request too large; sending less example code.' });
        attempt--;
        continue;
      }
      if (!response) continue;
      if (response.toolCalls.length === 0) messages.push({ role: 'user', content: 'Call write_file with the complete file.' });

      for (const call of response.toolCalls) {
        let problems;
        if (done) problems = ['This file is already written.'];
        else if (call.name !== 'write_file' || call.argsError) problems = [call.argsError ?? `Unknown tool "${call.name}".`];
        else problems = workspace.write(entry.path, call.args.content);
        done ||= problems.length === 0;
        const result = problems.length ? { content: `Rejected, nothing was written:\n- ${problems.join('\n- ')}`, isError: true } : { content: `Wrote ${entry.path}.` };
        log('tool', { name: call.name, args: { path: entry.path }, result: result.content, isError: !!result.isError });
        messages.push(toolResult(call, result));
      }
    }
    if (!done) throw new Error(`Could not write ${entry.path} after ${ATTEMPTS} attempts.`);
  }
  return { usage };
}
