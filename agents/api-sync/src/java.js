// Reads the parts of the Java sources that form the API: records and the mappings of @RestController classes.
// It understands the sample app's style. Anything else is reported in `problems`, never silently skipped.

const VERBS = { GetMapping: 'GET', PostMapping: 'POST', PutMapping: 'PUT', DeleteMapping: 'DELETE', PatchMapping: 'PATCH' };

/** Index just past the string or character literal that starts at `i`. */
function skipLiteral(code, i) {
  const quote = code[i];
  for (i++; i < code.length && code[i] !== quote; i++) if (code[i] === '\\') i++;
  return i + 1;
}

function stripComments(code) {
  let out = '';
  for (let i = 0; i < code.length; ) {
    if (code[i] === '"' || code[i] === "'") {
      const end = skipLiteral(code, i);
      out += code.slice(i, end);
      i = end;
    } else if (code.startsWith('//', i)) {
      while (i < code.length && code[i] !== '\n') i++;
    } else if (code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2);
      i = end < 0 ? code.length : end + 2;
      out += ' ';
    } else out += code[i++];
  }
  return out;
}

/** The text inside the parentheses opening at `open`, and where it ends. */
function parens(code, open) {
  for (let i = open, depth = 0; i < code.length; i++) {
    if (code[i] === '"' || code[i] === "'") i = skipLiteral(code, i) - 1;
    else if (code[i] === '(') depth++;
    else if (code[i] === ')' && --depth === 0) return { inner: code.slice(open + 1, i), end: i + 1 };
  }
  return { inner: code.slice(open + 1), end: code.length };
}

function splitList(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"' || text[i] === "'") i = skipLiteral(text, i) - 1;
    else if ('(<{'.includes(text[i])) depth++;
    else if (')>}'.includes(text[i])) depth--;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Takes the annotations off the front of a declaration. */
function annotated(text) {
  const annotations = [];
  let rest = text.trim();
  for (let found; (found = rest.match(/^@([\w.]+)\s*/)); ) {
    let end = found[0].length;
    let args = null;
    if (rest[end] === '(') ({ inner: args, end } = parens(rest, end));
    annotations.push({ name: found[1].split('.').pop(), args, text: rest.slice(0, end).trim() });
    rest = rest.slice(end).trim();
  }
  return { annotations, rest };
}

/** "final List<String> names" -> type and name. */
function declared(text) {
  const { annotations, rest } = annotated(text.replace(/^\s*final\s+/, ''));
  const found = rest.replace(/^final\s+/, '').match(/^([\s\S]+?)\s+(\w+)$/);
  return found && { annotations, type: found[1].replace(/\s+/g, ' ').trim(), name: found[2] };
}

function readRecords(code, file, records, problems) {
  for (const match of code.matchAll(/\brecord\s+(\w+)\s*(<[^>(]*>)?\s*\(/g)) {
    const [whole, name, generic] = match;
    if (generic) {
      problems.push(`${file}: record ${name} is generic and is not compared.`);
      continue;
    }
    const fields = [];
    for (const part of splitList(parens(code, match.index + whole.length - 1).inner)) {
      const field = declared(part);
      if (field) fields.push({ name: field.name, type: field.type, annotations: field.annotations.map((a) => a.text) });
      else problems.push(`${file}: could not read a field of record ${name}: ${part}`);
    }
    records[name] = { file, fields };
  }
}

/** The path written in a mapping annotation, or null if it is not a plain literal. */
function mappingPath(args) {
  if (args === null || !args.trim()) return '';
  const parts = splitList(args);
  const named = parts.find((p) => /^(value|path)\s*=/.test(p));
  const value = named ? named.replace(/^\w+\s*=\s*/, '') : parts.find((p) => !/^\w+\s*=/.test(p));
  if (value === undefined) return '';
  return value.match(/^\{?\s*"([^"]*)"\s*\}?$/)?.[1] ?? null;
}

const join = (base, rest) => `/${[base, rest].join('/').split('/').filter(Boolean).join('/')}`;

function readController(code, file, endpoints, problems) {
  const classAt = code.search(/\bclass\s+\w+/);
  if (classAt < 0 || !/@RestController\b/.test(code.slice(0, classAt))) return;
  const baseAt = code.slice(0, classAt).search(/@RequestMapping\s*\(/);
  const base = baseAt < 0 ? '' : mappingPath(parens(code, code.indexOf('(', baseAt)).inner);
  if (base === null) return void problems.push(`${file}: the class @RequestMapping is not a plain path; its endpoints are not compared.`);

  const mapping = /@(Get|Post|Put|Delete|Patch|Request)Mapping\b/g;
  mapping.lastIndex = classAt;
  for (let match; (match = mapping.exec(code)); ) {
    const { annotations, rest } = annotated(code.slice(match.index));
    const own = annotations[0];
    const path = mappingPath(own.args);
    const method = VERBS[own.name] ?? own.args?.match(/RequestMethod\.(\w+)/)?.[1];
    const open = rest.indexOf('(');
    const signature = rest.slice(0, open).replace(/\b(public|protected|private|static|final)\b/g, '').trim().match(/^([\s\S]+?)\s+(\w+)$/);
    if (path === null || !method || !signature) {
      problems.push(`${file}: could not read the mapping ${own.text}.`);
      continue;
    }
    const params = splitList(parens(rest, open).inner).map(declared);
    const body = params.find((p) => p?.annotations.some((a) => a.name === 'RequestBody'))?.type ?? null;
    const returns = signature[1].replace(/\s+/g, ' ').trim().replace(/^ResponseEntity<(.*)>$/, '$1');
    endpoints.push({ method, path: join(base, path), returns, body, file });
    mapping.lastIndex = code.length - rest.length + open;
  }
}

export const typeNames = (type) => type?.match(/[A-Za-z_]\w*/g) ?? [];

export function readJava(files) {
  const records = {};
  const endpoints = [];
  const problems = [];
  const classes = new Map();
  for (const { path, code } of files) {
    const clean = stripComments(code);
    for (const [, name] of clean.matchAll(/\bclass\s+(\w+)/g)) classes.set(name, path);
    readRecords(clean, path, records, problems);
    readController(clean, path, endpoints, problems);
  }
  const used = new Set(endpoints.flatMap((e) => [...typeNames(e.returns), ...typeNames(e.body)]));
  for (const name of used) if (classes.has(name) && !records[name]) problems.push(`${classes.get(name)}: ${name} is not a record; its fields are not compared.`);
  return { records, endpoints, problems };
}
