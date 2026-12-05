// A fixed list of requests, asked of the old and the new app. Tests can all pass while answers change.
import { existsSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { clip } from '../../shared/exec.js';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE'];
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

export function readProbes(file) {
  if (!existsSync(file)) throw new Error(`The probe file ${file} is missing.`);
  const probes = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(probes) || !probes.length) throw new Error(`${file} must be a list with at least one probe.`);
  for (const probe of probes) {
    // A path only: a probe can never send a request to another machine.
    const ok = typeof probe?.name === 'string' && METHODS.includes(probe.method) && /^\/(?![/\\])\S*$/.test(probe.path ?? '');
    if (!ok) throw new Error(`Each probe needs a name, a method (${METHODS.join(', ')}) and a path starting with one "/": ${JSON.stringify(probe)}`);
  }
  return probes;
}

export async function askApp(base, probes, fetchFn = fetch) {
  const answers = [];
  for (const { name, method, path, body } of probes) {
    const sent = body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } };
    const response = await fetchFn(`${base}${path}`, { method, redirect: 'manual', signal: AbortSignal.timeout(10000), ...sent });
    const text = await response.text();
    let parsed = null; // only JSON is compared; other pages carry things like session ids
    if (/json/i.test(response.headers.get('content-type') ?? '')) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    answers.push({ name, status: response.status, body: parsed });
  }
  return answers;
}

const isTime = (value) => typeof value === 'string' && TIME.test(value);
/** How a moment is written: the digits blanked, and no fraction because its length varies. */
const writing = (time) => time.replace(/\.\d+/, '').replace(/\d/g, '0');

/** Moments differ between two runs, so they are not compared. */
const steady = (value) => {
  if (typeof value === 'string') return isTime(value) ? '<time>' : value;
  if (Array.isArray(value)) return value.map(steady);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, steady(v)]));
  return value;
};

function rewritten(old, now) {
  if (isTime(old) && isTime(now)) return writing(old) === writing(now) ? null : `${old} → ${now}`;
  if (!old || !now || typeof old !== 'object' || typeof now !== 'object') return null;
  for (const key of Object.keys(old)) {
    const found = rewritten(old[key], now[key]);
    if (found) return found;
  }
  return null;
}

/** Not counted as a difference, but the user should know. One line per request. */
export const timeFormats = (before, after) =>
  before.flatMap((old, i) => {
    const found = rewritten(old.body, after[i]?.body);
    return found ? [`${old.name}: ${found}`] : [];
  });

const shown = (answer) => (answer ? `${answer.status} ${clip(JSON.stringify(answer.body), 300)}` : 'no answer');

export function compare(before, after) {
  return before.flatMap((old, i) => {
    const now = after[i];
    if (now && old.status === now.status && isDeepStrictEqual(steady(old.body), steady(now.body))) return [];
    return [`${old.name}\n    before: ${shown(old)}\n    after:  ${shown(now)}`];
  });
}
