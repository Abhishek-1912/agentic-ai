#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAI } from '../../shared/ai.js';
import { askTerminal as ask } from '../../shared/approval.js';
import { createLogger } from '../../shared/log.js';
import { format } from './format.js';
import { createMockModel } from './mock.js';
import { runSync } from './run.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `Usage: npm run agent:sync -- [options]
  --base <ref>        compare the backend with this commit or branch   (default: HEAD)
  --report-only       show what changed and change nothing
  --project <dir>     project with backend/ and frontend/             (default: sample-app)
  --provider <name>   mock | groq | anthropic                         (default: AI_PROVIDER or mock)
  --keep              keep the changes made in mock mode`;

async function main() {
  const { values } = parseArgs({
    options: { base: { type: 'string', default: 'HEAD' }, 'report-only': { type: 'boolean', default: false }, project: { type: 'string' }, provider: { type: 'string' }, keep: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const project = path.resolve(values.project ?? path.join(repo, 'sample-app'));
  const reportOnly = values['report-only'];
  // A report needs no model, so it needs no key either.
  const provider = reportOnly ? 'mock' : (values.provider ?? process.env.AI_PROVIDER ?? 'mock');
  const mock = provider === 'mock';
  const log = createLogger(path.join(repo, 'logs/api-sync'), 'run', format);
  const ai = createAI({
    provider,
    mockModel: mock ? createMockModel(project) : undefined,
    onWait: ({ status, seconds }) => log('note', { text: `API returned ${status}; waiting ${seconds}s (rate limit).` }),
  });
  log('start', { base: values.base, provider: reportOnly ? 'none (report only)' : `${ai.provider} (${ai.model})` });

  const result = await runSync({ ai, project, base: values.base, reportOnly, ask, log });

  if (result.rejectedAttempt && Object.keys(result.rejectedAttempt).length) {
    writeFileSync(`${log.base}-attempt.json`, JSON.stringify({ files: result.rejectedAttempt }, null, 2));
    console.log(`  the attempt is saved in ${log.base}-attempt.json`);
  }
  if (mock && result.status === 'synced' && !values.keep) {
    result.undo();
    console.log('  mock mode: removed the demo changes (use --keep to keep them)');
  }
  console.log(`  full log: ${log.base}.log`);
  return ['synced', 'no-changes', 'report'].includes(result.status) ? 0 : 1;
}

main().then(
  (code) => (process.exitCode = code),
  (error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  },
);
