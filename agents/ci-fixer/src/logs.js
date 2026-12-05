// A GitHub log is long and untrusted. This picks it apart in code and removes anything that looks like a key.
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bgsk_\w+/g, /\bsk-[\w-]{8,}/g, /\bgh[a-z]_\w+/g, /\bgithub_pat_\w+/g, /\bAKIA[0-9A-Z]{16}\b/g,
  /\bnpm_[A-Za-z0-9]{20,}/g, /\bxox[a-z]-[\w-]+/g, /\bglpat-[\w-]+/g, /\borg_\w+/g, /\borg-[A-Za-z0-9]{16,}/g,
  /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g,
];
// The value after a word that announces it.
const ANNOUNCED = [/\b((?:Bearer|Api-Key)\s+)[\w.~+/=-]{12,}/g, /(--(?:token|password|api-key|secret)[ =])\S+/g, /(organization-id:\s*)\S+/g];
const NAMED = /\b([\w-]*(?:key|token|secret|password))(["']?\s*[=:]\s*["']?)(?!\[removed\])([^\s"',;]+)/gi;
// Compiler messages quote code; a type, a call or a property is not a key.
const CODE = /\(|^[{<[]|^(?:string|number|boolean|unknown|String|null|undefined|true|false)\b|^[A-Za-z_]\w*\.[A-Za-z_]\w*$/;

export function redact(text) {
  const known = SECRETS.reduce((t, pattern) => t.replace(pattern, '[removed]'), text);
  const announced = ANNOUNCED.reduce((t, pattern) => t.replace(pattern, '$1[removed]'), known);
  return announced.replace(NAMED, (whole, name, sign, value) => (CODE.test(value) ? whole : `${name}${sign}[removed]`));
}

const clean = (line) => line.replace(/\x1b\[[0-9;]*m/g, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '');

/** `gh run view --log-failed` prints "job<TAB>step<TAB>time message". Anything else is kept as one job. */
export function readLog(text) {
  const jobs = new Map();
  for (const raw of text.replace(/^﻿/, '').trimEnd().split(/\r?\n/)) {
    const parts = raw.split('\t');
    const [name, step, rest] = parts.length >= 3 ? [parts[0].replace(/^﻿/, ''), parts[1], parts.slice(2).join('\t')] : ['unknown', null, raw];
    if (!jobs.has(name)) jobs.set(name, { name, steps: [], lines: [] });
    const job = jobs.get(name);
    if (step && !job.steps.includes(step)) job.steps.push(step);
    job.lines.push(clean(rest.replace(/^﻿/, '')));
  }
  // Cleaned as one text, because a private key runs over several lines.
  return { jobs: [...jobs.values()].map((job) => ({ ...job, lines: redact(job.lines.join('\n')).split('\n') })) };
}

const INTERESTING = /ERROR|error TS|FAIL|✗|✖|×|Caused by|Exception/;

/** The error lines with their neighbours, then the end of the log, within `maxChars`. */
export function excerpt(lines, maxChars) {
  const around = new Set();
  lines.forEach((line, i) => {
    if (!INTERESTING.test(line)) return;
    for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 2); j++) around.add(j);
  });
  const text = (indexes) => indexes.map((i) => lines[i]).join('\n');
  const errors = text([...around].sort((a, b) => a - b));
  const end = text(lines.map((_, i) => i).slice(-10).filter((i) => !around.has(i)));
  const whole = [errors, end].filter(Boolean).join('\n…\n');
  if (whole.length <= maxChars) return whole;
  const tail = end.slice(-Math.floor(maxChars * 0.25));
  return `${errors.slice(0, maxChars - tail.length - 3)}\n…\n${tail}`.slice(0, maxChars);
}
