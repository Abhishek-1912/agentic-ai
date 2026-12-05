#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAI } from '../../shared/ai.js';
import { askTerminal as ask } from '../../shared/approval.js';
import { createLogger } from '../../shared/log.js';
import { verify } from '../../shared/verify.js';
import { recordAnswers } from './app.js';
import { missingTools, testBackend } from './checks.js';
import { format } from './format.js';
import { createMockModel } from './mock.js';
import { readProbes } from './probes.js';
import { TARGET } from './rules.js';
import { runUpgrade } from './run.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `Usage: npm run agent:upgrade -- [options]
  (no option)         upgrade the backend from Spring Boot 3.5 to ${TARGET}
  --report-only       list the changes it would make, change nothing
  --project <dir>     project with backend/ and frontend/             (default: sample-app)
  --probes <file>     requests to compare                             (default: <project>/upgrade-probes.json)
  --provider <name>   mock | groq | anthropic                         (default: AI_PROVIDER or mock)
  --keep              keep the changes made in mock mode`;

async function main() {
  const { values } = parseArgs({
    options: { 'report-only': { type: 'boolean', default: false }, project: { type: 'string' }, probes: { type: 'string' }, provider: { type: 'string' }, keep: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const project = path.resolve(values.project ?? path.join(repo, 'sample-app'));
  const reportOnly = values['report-only'];
  const probes = reportOnly ? [] : readProbes(path.resolve(values.probes ?? path.join(project, 'upgrade-probes.json')));
  // A report needs no model, so it needs no key either.
  const provider = reportOnly ? 'mock' : (values.provider ?? process.env.AI_PROVIDER ?? 'mock');
  const mock = provider === 'mock';
  const log = createLogger(path.join(repo, 'logs/upgrade'), 'run', format);
  const ai = createAI({
    provider,
    mockModel: mock ? createMockModel(project) : undefined,
    onWait: ({ status, seconds }) => log('note', { text: `API returned ${status}; waiting ${seconds}s (rate limit).` }),
  });
  log('start', { project, provider: reportOnly ? 'none (report only)' : `${ai.provider} (${ai.model})` });

  const steps = {
    preflight: () => missingTools(project),
    test: () => testBackend({ project }),
    record: () => recordAnswers({ project, probes }),
    verifyAll: () => verify({ project }),
  };
  const result = await runUpgrade({ ai, project, probes, reportOnly, ask, steps, log });

  if (result.rejectedAttempt && Object.keys(result.rejectedAttempt).length) {
    writeFileSync(`${log.base}-attempt.json`, JSON.stringify({ files: result.rejectedAttempt }, null, 2));
    console.log(`  the attempt is saved in ${log.base}-attempt.json`);
  }
  if (mock && result.status === 'upgraded' && !values.keep) {
    result.undo();
    console.log('  mock mode: removed the demo changes (use --keep to keep them)');
  }
  console.log(`  full log: ${log.base}.log`);
  return ['upgraded', 'report', 'nothing-to-do'].includes(result.status) ? 0 : 1;
}

main().then(
  (code) => (process.exitCode = code),
  (error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  },
);
