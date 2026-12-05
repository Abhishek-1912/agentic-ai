#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAI } from '../../shared/ai.js';
import { interruptFromPrompt } from '../../shared/approval.js';
import { runCommand } from '../../shared/exec.js';
import { createLogger } from '../../shared/log.js';
import { verify } from '../../shared/verify.js';
import { format } from './format.js';
import { createMockModel } from './mock.js';
import { runBugFix } from './run.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `Usage: npm run agent:fix -- --error <file with the error> [options]
  --project <dir>     project with backend/ and frontend/   (default: sample-app)
  --provider <name>   mock | groq | anthropic               (default: AI_PROVIDER or mock)
  --keep              keep the changes made in mock mode`;

async function ask(question) {
  if (!process.stdin.isTTY) {
    console.log(`${question}\n(no interactive terminal: treated as "no")`);
    return undefined;
  }
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C while a question is open must reach the same handler as everywhere else.
  lines.on('SIGINT', () => interruptFromPrompt());
  try {
    return await lines.question(`\n${question}`);
  } finally {
    lines.close();
  }
}

function readError(file) {
  if (!file || path.basename(file).startsWith('.env')) return '';
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

async function main() {
  const { values } = parseArgs({
    options: { error: { type: 'string' }, project: { type: 'string' }, provider: { type: 'string' }, keep: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } },
  });
  const error = readError(values.error);
  if (values.help || !error) {
    if (!values.help && values.error) console.log(`Cannot use "${values.error}": it must be a readable, non-empty text file with the error.`);
    console.log(USAGE);
    return values.help ? 0 : 2;
  }

  const project = path.resolve(values.project ?? path.join(repo, 'sample-app'));
  const provider = values.provider ?? process.env.AI_PROVIDER ?? 'mock';
  const mock = provider === 'mock';
  const log = createLogger(path.join(repo, 'logs/bug-fixer'), 'run', format);
  const ai = createAI({
    provider,
    mockModel: mock ? createMockModel(project) : undefined,
    onWait: ({ status, seconds }) => log('note', { text: `API returned ${status}; waiting ${seconds}s (rate limit).` }),
  });
  log('start', { error: values.error, provider: `${ai.provider} (${ai.model})` });

  const result = await runBugFix({ ai, project, error, ask, log, execute: runCommand, check: () => verify({ project }) });

  if (result.rejectedAttempt && Object.keys(result.rejectedAttempt).length) {
    writeFileSync(`${log.base}-attempt.json`, JSON.stringify({ diagnosis: result.diagnosis, files: result.rejectedAttempt }, null, 2));
    console.log(`  the attempt is saved in ${log.base}-attempt.json`);
  }
  if (mock && result.status === 'fixed' && !values.keep) {
    result.undo();
    console.log('  mock mode: removed the demo changes (use --keep to keep them)');
  }
  console.log(`  full log: ${log.base}.log`);
  return result.status === 'fixed' ? 0 : 1;
}

main().then(
  (code) => (process.exitCode = code),
  (error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  },
);
