// Step 0: pick the exception and the project's own files out of a pasted error. No model involved.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { existsExactly, resolveInside } from '../../shared/paths.js';

const MAX_LOCATIONS = 5;
const EXCEPTION = /\b(?:[\w$]+\.)*([A-Z]\w*(?:Exception|Error))\b(?::[ \t]*([^\n]*))?/;
const JAVA_FRAME = /\bat\s+(?:[\w.@-]*\/+)?([\w$.]+)\.[\w$<>]+\((\w+)\.java:(\d+)\)/;
const SCRIPT_FRAME = /(\S*?)\bsrc\/([\w@./-]+\.tsx?)(?:\?[^:\s)]*)?:(\d+)/;

function candidates(line) {
  const java = line.match(JAVA_FRAME);
  if (java) {
    const folder = java[1].split('.').slice(0, -1).join('/');
    return ['main', 'test'].map((set) => ({ file: `backend/src/${set}/java/${folder}/${java[2]}.java`, line: Number(java[3]) }));
  }
  const script = line.match(SCRIPT_FRAME);
  if (!script || script[1].includes('node_modules')) return [];
  return [{ file: `frontend/src/${script[2]}`, line: Number(script[3]) }];
}

function inProject(project, file) {
  try {
    return resolveInside(project, file).relative === file && existsExactly(project, file);
  } catch {
    return false;
  }
}

export function readTrace(project, text) {
  const lines = text.split('\n');
  // The last "Caused by:" is the root cause.
  const cause = lines.filter((l) => /^\s*Caused by:/.test(l)).at(-1);
  const found = (cause ?? text).match(EXCEPTION);
  const locations = new Map();
  for (const line of lines) {
    const hit = candidates(line).find((c) => inProject(project, c.file));
    if (hit && locations.size < MAX_LOCATIONS) locations.set(`${hit.file}:${hit.line}`, hit);
  }
  return { exception: found?.[1] ?? null, message: found?.[2]?.trim() ?? '', locations: [...locations.values()] };
}

export function snippets(project, locations, around = 6) {
  return locations
    .map(({ file, line }) => {
      const body = readFileSync(path.join(project, file), 'utf8').trimEnd().split('\n');
      const from = Math.max(0, Math.min(line, body.length) - 1 - around);
      const shown = body.slice(from, line + around).map((text, i) => `${from + i + 1 === line ? '>' : ' '} ${String(from + i + 1).padStart(4)} | ${text.slice(0, 200)}`);
      return `--- ${file} (line ${line})\n${shown.join('\n')}`;
    })
    .join('\n');
}
