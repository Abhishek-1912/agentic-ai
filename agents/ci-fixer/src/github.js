// Reading a CI run with the user's own `gh`. Only "run list" and "run view" are ever used.
import { execFile } from 'node:child_process';

const WORKFLOW = 'ci.yml';

export const gh = (project) => (args) =>
  new Promise((resolve) => {
    execFile('gh', args, { cwd: project, timeout: 120_000, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve({ exitCode: 0, output: stdout });
      resolve({ exitCode: error.code === 'ENOENT' ? 127 : Number(error.code) || 1, output: stderr || error.message });
    });
  });

async function ask(execute, args) {
  const { exitCode, output } = await execute(args);
  if (exitCode === 0) return output;
  if (exitCode === 127 || /gh auth login|not logged in/i.test(output)) throw new Error('gh is not installed or not logged in (run "gh auth login").');
  throw new Error(`gh failed: ${output.trim().slice(0, 300)}`);
}

export async function findRun({ project, runId, branch, execute = gh(project) }) {
  let id = runId;
  if (id === undefined) {
    const [latest] = JSON.parse(await ask(execute, ['run', 'list', '--branch', branch, '--workflow', WORKFLOW, '--limit', '1', '--json', 'databaseId']));
    if (!latest) throw new Error(`No CI run was found for branch ${branch}.`);
    id = String(latest.databaseId);
  }
  if (!/^\d+$/.test(id)) throw new Error('The run id must be a number.');
  const run = JSON.parse(await ask(execute, ['run', 'view', id, '--json', 'databaseId,headSha,status,conclusion,jobs']));
  const status = run.status !== 'completed' ? 'running' : run.conclusion === 'success' ? 'passed' : 'failed';
  const failed = (run.jobs ?? [])
    .filter((job) => job.conclusion === 'failure')
    .map((job) => ({ job: job.name, step: job.steps?.find((s) => s.conclusion === 'failure')?.name ?? '' }));
  const log = status === 'failed' ? await ask(execute, ['run', 'view', id, '--log-failed']) : '';
  return { id, sha: run.headSha, status, failed, log };
}
