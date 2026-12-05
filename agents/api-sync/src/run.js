// The whole pipeline: compare → report → approve → types by code → check → fix → approve the result.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseAnswer } from '../../shared/approval.js';
import { approveChanges, describeChanges, KEEP_PROMPT } from '../../shared/review.js';
import { requireCleanGit } from '../../shared/workspace.js';
import { checkFrontend, CLIENT } from './check.js';
import { compare } from './compare.js';
import { fixSync } from './fix.js';
import { readApi } from './snapshot.js';
import { applyEdits, buildEdits, drift, readMap } from './types.js';
import { clientCalls, unjudged, unmatched } from './urls.js';
import { TYPES, workspaceFor } from './workspace.js';

// Ctrl+C, `kill`, and closing the terminal, with their usual exit codes.
const STOP_SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const ICONS = { breaking: '❌', warning: '⚠️ ', safe: '✅' };

const readIfThere = (project, file) => (existsSync(path.join(project, file)) ? readFileSync(path.join(project, file), 'utf8') : '');

function report(base, changes, stale, notes) {
  const lines = [`\nChanges in the API since ${base}:`];
  lines.push(...(changes.length ? changes.map((c) => `  ${ICONS[c.severity]} ${c.severity.padEnd(8)} ${c.text}`) : ['  none']));
  if (stale.length) lines.push('\nCalls that no longer match a controller:', ...stale.map((s) => `  ${s}`));
  if (notes.length) lines.push('\nNotes:', ...notes.map((n) => `  ${n}`));
  return lines.join('\n');
}

const describeEdit = (e) => (e.action === 'remove' ? `  remove ${e.iface}.${e.field}` : `  ${e.action === 'add' ? 'add   ' : 'change'} ${e.iface}.${e.field}: ${e.type}`);

export async function runSync({ ai, project, base = 'HEAD', reportOnly = false, ask, check, log, requireClean = requireCleanGit, signals = process, exit = process.exit }) {
  const usage = { input: 0, output: 0 };
  const runCheck = check ?? ((endpoints, unread) => checkFrontend({ project, endpoints, unread }));
  let workspace;
  const finish = (status, detail, extra = {}) => {
    const result = { status, detail, changed: [], usage, ...extra };
    log('end', { status, detail, changed: result.changed, usage });
    return result;
  };
  /** Puts the frontend back and ends the run, keeping what was written. */
  const abandon = (status, detail) => {
    const rejectedAttempt = workspace?.attempt();
    workspace?.restore();
    return finish(status, workspace ? `${detail}\nThe frontend was restored.` : detail, { rejectedAttempt });
  };
  const handlers = Object.entries(STOP_SIGNALS).map(([signal, code]) => [
    signal,
    () => {
      workspace?.restore(); // first, because the terminal may already be gone
      log('note', { text: 'Interrupted: the frontend was restored.' });
      exit(code);
    },
  ]);
  const checked = async (endpoints, unread) => {
    log('step', { text: endpoints ? 'checking the frontend' : 'checking the frontend before any change' });
    const result = await runCheck(endpoints, unread);
    log('check', result);
    return result;
  };

  try {
    if (!reportOnly) requireClean(path.join(project, 'frontend'));
    const before = readApi(project, base);
    const after = readApi(project);
    const changes = compare(before, after);
    const map = readMap(project);
    const source = readIfThere(project, TYPES);
    const client = readIfThere(project, CLIENT);
    const calls = clientCalls(client);
    const stale = unmatched(calls.calls, after.endpoints, after.unread);
    const unsure = [
      ...calls.unchecked.map((line) => `client.ts:${line} could not check this URL.`),
      ...unjudged(calls.calls, after.endpoints, after.unread).map((c) => `client.ts:${c.line} could not check ${c.method} ${c.url}: its controller was not fully read.`),
      ...(client && !calls.calls.length && !calls.unchecked.length ? ['No request() or fetch() call was recognised in client.ts, so no URL was checked.'] : []),
    ];
    const planned = await buildEdits({ after, changes, map, source, askNullable: async () => true });
    const notes = [...planned.notes, ...unsure, ...drift(before, source, map).map((n) => `already different: ${n}`)];
    log('report', { text: report(base, changes, stale, notes), changes });
    if (reportOnly) return finish('report', 'Report only: nothing was changed.');
    if (planned.edits.length === 0 && stale.length === 0) {
      const look = changes.some((c) => c.severity === 'breaking') ? ' There are breaking changes above that the agent cannot apply; check them by hand.' : '';
      return finish('no-changes', `Nothing to change in the frontend.${look}`);
    }
    if (!(await checked(null)).passed) return abandon('failed', 'The frontend checks already fail before any change. Fix that first.');

    const { edits } = await buildEdits({
      after, changes, map, source,
      // Only a clear "no" makes a field non-null: assuming null makes the compiler demand handling.
      askNullable: async (record, field) => !/^no?$/i.test((await ask(`Can ${record}.${field} be null? (y/n) `))?.trim() ?? ''),
    });
    const updated = applyEdits(source, edits);
    if (updated.problems.length) return abandon('failed', updated.problems.join('\n'));
    const plan = [edits.length ? `\nChanges to ${TYPES}:\n${edits.map(describeEdit).join('\n')}` : `\n${TYPES} needs no change.`, 'Then the frontend is checked, and the model repairs what fails.'].join('\n');
    if (parseAnswer(await ask(`${plan}\nApply these changes to the frontend? (y/n) `)).decision !== 'yes') return abandon('rejected', 'Not approved.');

    for (const [signal, handler] of handlers) signals.once(signal, handler);
    workspace = workspaceFor(project, []);
    if (edits.length) {
      const problems = workspace.writeTypes(updated.source);
      if (problems.length) return abandon('failed', problems.join('\n'));
    }
    const first = await checked(after.endpoints, after.unread);
    if (!first.passed) {
      const sentChanged = changes.some((c) => c.record && c.role !== 'response' && c.severity === 'breaking');
      for (const file of [...first.files, ...(sentChanged ? [CLIENT] : [])]) workspace.addFile({ path: file, action: 'edit' });
      const approveFile = async (entry) => parseAnswer(await ask(`The agent also wants to change ${entry.path}\n  Reason: ${entry.purpose}\nAllow? (y/n) `)).decision === 'yes';
      const fixed = await fixSync({ ai, project, changes, first, workspace, check: () => checked(after.endpoints, after.unread), approveFile, log, usage });
      if (!fixed.passed) return abandon('failed', fixed.reason);
    }
    const changed = workspace.changed();
    const caveat = unsure.length ? ' Not every URL could be checked; see the notes above.' : '';
    const question = `All checks pass.${caveat} Review the changes:\n\n${describeChanges(project, changed)}\n${KEEP_PROMPT}`;
    if (!(await approveChanges(ask, question))) return abandon('rejected', 'The checks passed, but you did not keep the changes.');
    return finish('synced', 'Changes approved. They are not committed yet.', { changed, undo: workspace.restore });
  } catch (problem) {
    return abandon('failed', problem.message);
  } finally {
    for (const [signal, handler] of handlers) signals.removeListener(signal, handler);
  }
}
