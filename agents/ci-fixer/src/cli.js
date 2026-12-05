#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAI } from '../../shared/ai.js';
import { askTerminal as ask } from '../../shared/approval.js';
import { createLogger } from '../../shared/log.js';
import { runChecks } from './checks.js';
import { format } from './format.js';
import { findRun } from './github.js';
import { createMockModel } from './mock.js';
import { runCiFix } from './run.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `Usage: npm run agent:ci -- [options]
  (no option)         the latest CI run of the current branch, read with gh
  --run <id>          a particular run
  --log <file>        a saved log; GitHub is not asked
  --report-only       reproduce and explain, change nothing, use no model
  --project <dir>     project with backend/ and frontend/             (default: sample-app)
  --provider <name>   mock | groq | anthropic                         (default: AI_PROVIDER or mock)
  --keep              keep the changes made in mock mode`;

async function readSource(project, values) {
  if (values.log !== undefined) {
    const file = path.resolve(values.log);
    const logText = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (!logText.trim()) throw new Error(`The log file ${values.log} is missing or empty.`);
    return { source: { logText }, label: `saved log ${values.log}` };
  }
  const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: project, encoding: 'utf8' }).trim();
  const run = await findRun({ project, runId: values.run, branch });
  return { source: { run }, label: `GitHub run ${run.id} (${run.status})` };
}

async function main() {
  const { values } = parseArgs({
    options: { run: { type: 'string' }, log: { type: 'string' }, 'report-only': { type: 'boolean', default: false }, project: { type: 'string' }, provider: { type: 'string' }, keep: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const project = path.resolve(values.project ?? path.join(repo, 'sample-app'));
  const { source, label } = await readSource(project, values);
  const reportOnly = values['report-only'];
  // A report needs no model, so it needs no key either.
  const provider = reportOnly ? 'mock' : (values.provider ?? process.env.AI_PROVIDER ?? 'mock');
  const mock = provider === 'mock';
  const log = createLogger(path.join(repo, 'logs/ci-fixer'), 'run', format);
  const ai = createAI({
    provider,
    mockModel: mock ? createMockModel(project) : undefined,
    onWait: ({ status, seconds }) => log('note', { text: `API returned ${status}; waiting ${seconds}s (rate limit).` }),
  });
  log('start', { source: label, provider: reportOnly ? 'none (report only)' : `${ai.provider} (${ai.model})` });

  const result = await runCiFix({ ai, project, source, reportOnly, ask, check: (sides) => runChecks({ project, sides }), log });

  if (result.rejectedAttempt && Object.keys(result.rejectedAttempt).length) {
    writeFileSync(`${log.base}-attempt.json`, JSON.stringify({ files: result.rejectedAttempt }, null, 2));
    console.log(`  the attempt is saved in ${log.base}-attempt.json`);
  }
  if (mock && result.status === 'fixed' && !values.keep) {
    result.undo();
    console.log('  mock mode: removed the demo changes (use --keep to keep them)');
  }
  console.log(`  full log: ${log.base}.log`);
  return ['fixed', 'passed', 'report'].includes(result.status) ? 0 : 1;
}

main().then(
  (code) => (process.exitCode = code),
  (error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  },
);
