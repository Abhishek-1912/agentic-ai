// A compact list of the project's Java classes, so the builder never has to guess a package or a constructor.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { posix, walk } from '../../shared/paths.js';

const SOURCES = 'backend/src/main/java';
const MAX_CHARS = 5000;

const squash = (code) => code.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();

function describe(file) {
  const name = path.basename(file, '.java');
  const code = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .replace(/@(?!interface\b)[\w.]+(\s*\((?:[^()]|\([^()]*\))*\))?/g, '');
  const pkg = code.match(/^\s*package\s+([\w.]+)\s*;/m)?.[1];
  const declaration = code.match(new RegExp(`\\b(?:class|record|interface|enum)\\s+${name}\\b[^{]*`))?.[0];
  const constructors = [...code.matchAll(new RegExp(`(?:^|[{};])\\s*(?:public\\s+)?${name}\\s*\\(([^()]*)\\)\\s*(?:throws[^{;]*)?\\{`, 'gm'))]
    .map((match) => `new ${name}(${squash(match[1])})`);
  const full = pkg ? `${pkg}.${name}` : name;
  return { full, detail: [declaration && squash(declaration), ...constructors].filter(Boolean).join('; ') };
}

export function classMap(project, { exclude, namesOnly = false } = {}) {
  const classes = walk(path.join(project, SOURCES))
    .filter((file) => file.endsWith('.java') && posix(path.relative(project, file)) !== exclude)
    .sort()
    .map(describe);
  const render = (short) => classes.map((c) => (short || !c.detail ? `- ${c.full}` : `- ${c.full}: ${c.detail}`)).join('\n');
  const full = render(namesOnly);
  if (full.length <= MAX_CHARS) return full;
  const names = render(true);
  return names.length <= MAX_CHARS ? names : `${names.slice(0, MAX_CHARS)}\n…(list shortened)`;
}
