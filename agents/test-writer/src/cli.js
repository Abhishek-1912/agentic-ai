#!/usr/bin/env node
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAI } from '../../shared/ai.js';
import { askTerminal } from '../../shared/approval.js';
import { runAgent } from './agent.js';
import { createLogger } from './logger.js';
import { createMockModel } from './mock.js';
import { resolveTarget } from './targets.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `Usage: npm run agent:test-writer -- <ClassOrComponent...> [options]
  --project <dir>        project with backend/ and frontend/   (default: sample-app)
  --max-iterations <n>   model turns per target                (default: 10)
  --provider <name>      mock | groq | anthropic               (default: AI_PROVIDER or mock)
  --overwrite            replace a test file the agent would write if it already exists
  --keep                 keep the file written in mock mode`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      'max-iterations': { type: 'string', default: '10' },
      provider: { type: 'string' },
      overwrite: { type: 'boolean', default: false },
      keep: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length === 0) {
    console.log(USAGE);
    return values.help ? 0 : 1;
  }

  const project = path.resolve(values.project ?? path.join(repo, 'sample-app'));
  const provider = values.provider ?? process.env.AI_PROVIDER ?? 'mock';
  const mock = provider === 'mock';
  const maxIterations = Number(values['max-iterations']);
  if (!Number.isInteger(maxIterations) || maxIterations < 1) throw new Error('--max-iterations must be a positive number.');

  let failures = 0;
  for (const query of positionals) {
    const target = resolveTarget(project, query, { suffix: mock ? 'Mock' : '' });
    const testFile = path.join(project, target.testPath);
    if (existsSync(testFile) && !values.overwrite) {
      throw new Error(`${target.testPath} already exists. Pass --overwrite to let the agent replace it.`);
    }
    const log = createLogger(path.join(repo, 'logs/test-writer'), target.name);
    const ai = createAI({
      provider,
      mockModel: mock ? createMockModel(target) : undefined,
      onWait: ({ status, seconds }) => log('note', { text: `API returned ${status}; waiting ${seconds}s (rate limit).` }),
    });
    const result = await runAgent({ ai, project, target, log, maxIterations, ask: askTerminal });
    if (result.rejectedAttempt) {
      writeFileSync(`${log.base}.rejected.txt`, result.rejectedAttempt);
      console.log(`  last failing attempt saved to ${log.base}.rejected.txt (removed from the project)`);
    }
    if (mock && !values.keep && result.status === 'passed') {
      rmSync(testFile);
      console.log('  mock mode: removed the demo test file (use --keep to keep it)');
    }
    console.log(`  full log: ${log.base}.log`);
    if (result.status !== 'passed' || !result.productionUnchanged) failures++;
  }
  return failures ? 1 : 0;
}

main().then(
  (code) => (process.exitCode = code),
  (error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  },
);
