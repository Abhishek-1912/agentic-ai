#!/usr/bin/env node
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAI } from '../../shared/ai.js';
import { createLogger } from '../../shared/log.js';
import { format } from './format.js';
import { interruptFromPrompt } from './approval.js';
import { createMockModel } from './mock.js';
import { runScaffold } from './run.js';
import { verify } from './verify.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `Usage: npm run agent:scaffold -- "<ticket>" [options]
  --plan-only         make and save a plan, write nothing
  --plan <file>       build a saved plan (you are asked to approve it again)
  --project <dir>     project with backend/ and frontend/   (default: sample-app)
  --provider <name>   mock | groq | anthropic               (default: AI_PROVIDER or mock)
  --keep              keep the files written in mock mode`;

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

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      provider: { type: 'string' },
      plan: { type: 'string' },
      'plan-only': { type: 'boolean', default: false },
      keep: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const saved = values.plan ? JSON.parse(readFileSync(values.plan, 'utf8')) : undefined;
  const ticket = saved?.ticket ?? positionals.join(' ').trim();
  if (values.help || !ticket) {
    console.log(USAGE);
    return values.help ? 0 : 1;
  }

  const project = path.resolve(values.project ?? path.join(repo, 'sample-app'));
  const provider = values.provider ?? process.env.AI_PROVIDER ?? 'mock';
  const mock = provider === 'mock';
  const log = createLogger(path.join(repo, 'logs/scaffolder'), 'run', format);
  const ai = createAI({
    provider,
    mockModel: mock ? createMockModel() : undefined,
    onWait: ({ status, seconds }) => log('note', { text: `API returned ${status}; waiting ${seconds}s (rate limit).` }),
  });
  log('start', { ticket, provider: `${ai.provider} (${ai.model})` });

  const planFile = `${log.base}-plan.json`;
  const result = await runScaffold({
    ai, project, ticket, log, ask,
    plan: saved?.plan,
    planOnly: values['plan-only'],
    check: () => verify({ project }),
    onPlan: (plan) => writeFileSync(planFile, `${JSON.stringify({ ticket, plan }, null, 2)}\n`),
  });

  if (result.status === 'planned') console.log(`  saved plan: ${path.relative(process.cwd(), planFile)}`);
  if (result.rejectedAttempt && Object.keys(result.rejectedAttempt).length) {
    writeFileSync(`${log.base}-attempt.json`, JSON.stringify(result.rejectedAttempt, null, 2));
    console.log(`  the failed attempt is saved in ${log.base}-attempt.json`);
  }
  if (mock && result.status === 'passed' && !values.keep) {
    for (const file of result.changed) rmSync(path.join(project, file));
    console.log('  mock mode: removed the demo file (use --keep to keep it)');
  }
  console.log(`  full log: ${log.base}.log`);
  return result.status === 'passed' || result.status === 'planned' ? 0 : 1;
}

main().then(
  (code) => (process.exitCode = code),
  (error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  },
);
