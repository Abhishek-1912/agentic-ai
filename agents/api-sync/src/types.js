// Updates the TypeScript interfaces by code. Only the affected field lines change.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { nullability, roles, tsType } from './compare.js';

const MAP_FILE = 'contract-map.json';

/** Which Java record is which TypeScript interface. */
export function readMap(project) {
  const file = path.join(project, MAP_FILE);
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${MAP_FILE} is not valid JSON: ${error.message}`);
  }
}

const OPENING = (name) => new RegExp(`^\\s*export\\s+interface\\s+${name}\\b`);
const FIELD = /^(\s*)(readonly\s+)?(\w+)(\?)?:\s*([^;{]*?)\s*;?(\s*\/\/.*)?$/;

const split = (source) => source.split(/\r?\n/);

/** The lines with comments and strings emptied, so that only real braces are counted. */
function bare(lines) {
  return lines.join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/.*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, (m) => m.replace(/[^\n]/g, '')).split('\n');
}

/** Line numbers of an interface written one field per line, and of the lines that are its own fields, or null. */
function block(lines, name) {
  const from = lines.findIndex((l) => OPENING(name).test(l));
  if (from < 0 || !/\{\s*(\/\/.*)?$/.test(lines[from])) return null;
  const code = bare(lines);
  const own = [];
  for (let i = from, depth = 0; i < lines.length; i++) {
    if (i > from && depth === 1) own.push(i);
    depth += (code[i].match(/\{/g)?.length ?? 0) - (code[i].match(/\}/g)?.length ?? 0);
    if (depth === 0) return /^\s*\}/.test(lines[i]) && i > from ? { from, to: i, own: own.filter((n) => n < i) } : null;
  }
  return null;
}

function fieldLines(lines, { own }) {
  const found = new Map();
  for (const i of own) {
    const match = lines[i].match(FIELD);
    if (match) found.set(match[3], { at: i, match });
  }
  return found;
}

/** Whether the type of the field on line `at` carries on below it. */
const runsOn = (lines, { at, match }) => !match[5] || /[|&<(,=]$/.test(match[5]) || /^\s*[|&]/.test(lines[at + 1] ?? '');

export async function buildEdits({ after, changes, map, source, askNullable }) {
  const edits = [];
  const notes = [];
  const lines = split(source);
  const note = (text) => notes.includes(text) || notes.push(text);
  for (const change of changes) {
    if (!['field-removed', 'field-added', 'field-retyped', 'field-nullability'].includes(change.kind)) continue;
    // A request field that merely became optional needs no change: sending it is still fine.
    if (change.kind === 'field-nullability' && change.severity === 'safe' && change.role === 'request') continue;
    const iface = map[change.record];
    if (!iface) {
      note(`${change.record} has no entry in ${MAP_FILE}, so no TypeScript type was written for it.`);
      continue;
    }
    if (!lines.some((l) => OPENING(iface).test(l))) {
      note(`${change.record} maps to ${iface}, which types.ts does not declare.`);
      continue;
    }
    if (change.json) {
      note(`${change.record}.${change.field} has a Jackson annotation, so its JSON name is not certain; update ${iface} by hand.`);
      continue;
    }
    if (change.kind === 'field-removed') {
      edits.push({ iface, field: change.field, action: 'remove' });
      continue;
    }
    const field = after.records[change.record].fields.find((f) => f.name === change.field);
    const type = tsType(field.type, map);
    if (type === null) {
      note(`${change.record}.${field.name} (${field.type}) cannot be translated; update ${iface} by hand.`);
      continue;
    }
    const nullable = nullability(field) ?? (await askNullable(change.record, field.name));
    edits.push({ iface, field: field.name, action: change.kind === 'field-added' ? 'add' : 'set', type: nullable ? `${type} | null` : type });
  }
  return { edits, notes };
}

export function applyEdits(source, edits) {
  const lines = split(source);
  const problems = [];
  for (const { iface, field, action, type } of edits) {
    const range = block(lines, iface);
    if (!range) {
      problems.push(`${iface} is not written one field per line, so ${iface}.${field} could not be updated.`);
      continue;
    }
    const existing = fieldLines(lines, range).get(field);
    if (existing && runsOn(lines, existing)) {
      problems.push(`${iface}.${field} is written over several lines in types.ts; update it by hand.`);
      continue;
    }
    if (action === 'remove') {
      if (existing) lines.splice(existing.at, 1);
      else problems.push(`${iface}.${field} was not found in types.ts.`);
    } else if (existing) {
      const [, indent, readonly = '', name, optional = '', , comment = ''] = existing.match;
      lines[existing.at] = `${indent}${readonly}${name}${optional}: ${type};${comment}`;
    } else if (action === 'add') {
      const indent = [...fieldLines(lines, range).values()][0]?.match[1] ?? '  ';
      lines.splice(range.to, 0, `${indent}${field}: ${type};`);
    } else problems.push(`${iface}.${field} was not found in types.ts.`);
  }
  return { source: lines.join(source.includes('\r\n') ? '\r\n' : '\n'), problems };
}

/** Differences that already exist. They are only reported. */
export function drift(api, source, map) {
  const lines = split(source);
  const used = roles(api);
  return Object.entries(map).flatMap(([record, iface]) => {
    const range = used.has(record) && block(lines, iface);
    if (!range) return [];
    const mine = [...fieldLines(lines, range).keys()];
    const theirs = api.records[record].fields.map((f) => f.name);
    return [
      ...theirs.filter((f) => !mine.includes(f)).map((f) => `${iface} has no field "${f}", which ${record} has.`),
      ...mine.filter((f) => !theirs.includes(f)).map((f) => `${iface} has a field "${f}" that ${record} does not have.`),
    ];
  });
}
