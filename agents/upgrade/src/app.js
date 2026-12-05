// Builds the backend, runs it on this computer only, and makes sure it is stopped again.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanOutput, runCommand, scrubEnv, summarizeMaven } from '../../shared/exec.js';
import { askApp } from './probes.js';

const KEPT = 20000;
const STOP_MS = 10000;

export class AppError extends Error {
  constructor(message, output = '') {
    super(message);
    this.output = output;
  }
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function build(project, execute) {
  const backend = path.join(project, 'backend');
  const run = await execute({ file: 'mvn', args: ['-B', '-ntp', 'package', '-DskipTests'], cwd: backend });
  if (run.exitCode !== 0 || run.timedOut) throw new AppError('The backend could not be packaged.', summarizeMaven(cleanOutput(run.output, project)).details);
  const target = path.join(backend, 'target');
  const jars = existsSync(target) ? readdirSync(target).filter((f) => f.endsWith('.jar') && !/-(sources|javadoc|tests)\.jar$/.test(f)) : [];
  if (jars.length !== 1) throw new AppError(`Expected one jar in backend/target, found ${jars.length}. Delete backend/target and try again.`);
  return { backend, jar: path.join('target', jars[0]) };
}

export async function startApp({ project, execute = runCommand, spawnFn = spawn, fetchFn = fetch, waitMs = 60000 }) {
  const { backend, jar } = await build(project, execute);
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawnFn('java', ['-jar', jar, `--server.port=${port}`, '--server.address=127.0.0.1'], { cwd: backend, env: scrubEnv(process.env), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let gone = false;
  const keep = (data) => (output = `${output}${data}`.slice(-KEPT));
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const exited = new Promise((resolve) => {
    const end = () => resolve((gone = true));
    child.once('exit', end);
    child.once('error', (error) => (keep(`\n${error.message}`), end()));
  });
  const killNow = () => child.kill('SIGKILL'); // an interrupt ends this process at once: take the app with it
  process.once('exit', killNow);

  async function stop() {
    process.removeListener('exit', killNow);
    if (gone) return;
    child.kill();
    const timer = setTimeout(killNow, STOP_MS);
    await exited;
    clearTimeout(timer);
  }

  const deadline = Date.now() + waitMs;
  while (!gone && Date.now() < deadline) {
    try {
      await fetchFn(url, { signal: AbortSignal.timeout(2000) });
      if (!gone) return { url, stop };
    } catch {
      await Promise.race([pause(Math.min(250, waitMs)), exited]);
    }
  }
  const why = gone ? 'The app stopped while starting.' : `The app did not answer within ${Math.round(waitMs / 1000)}s.`;
  await stop();
  throw new AppError(why, cleanOutput(output, project));
}

export async function recordAnswers({ project, probes, start = startApp, fetchFn }) {
  const app = await start({ project });
  try {
    return await askApp(app.url, probes, fetchFn);
  } finally {
    await app.stop();
  }
}
