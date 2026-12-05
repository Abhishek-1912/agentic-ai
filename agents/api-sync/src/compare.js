// What changed between two versions of the API, and how much it matters to the frontend.
import { typeNames } from './java.js';

const PRIMITIVES = /^(boolean|byte|short|char|int|long|float|double)$/;
const NUMBERS = /^(byte|short|int|long|float|double|Byte|Short|Integer|Long|Float|Double|BigDecimal|BigInteger)$/;
const STRINGS = /^(char|Character|String|UUID|Instant|LocalDate|LocalDateTime|LocalTime|OffsetDateTime|ZonedDateTime)$/;
const BOXED = { boolean: 'Boolean', byte: 'Byte', short: 'Short', char: 'Character', int: 'Integer', long: 'Long', float: 'Float', double: 'Double' };
const RANK = { breaking: 0, warning: 1, safe: 2 };

const named = (annotation) => annotation.match(/^@(?:[\w.]*\.)?(\w+)/)?.[1];
const has = (field, ...names) => field.annotations.some((a) => names.includes(named(a)));

/** false: never null; true: may be null; undefined: Java does not say. */
export function nullability(field) {
  if (PRIMITIVES.test(field.type) || has(field, 'NotNull', 'NotBlank', 'NotEmpty')) return false;
  return has(field, 'Nullable') ? true : undefined;
}

export function tsType(javaType, map) {
  if (STRINGS.test(javaType)) return 'string';
  if (NUMBERS.test(javaType)) return 'number';
  if (/^(boolean|Boolean)$/.test(javaType)) return 'boolean';
  const list = javaType.match(/^(?:List|Set)<\s*(.+?)\s*>$/);
  if (list) {
    const inner = tsType(list[1], map);
    return inner && `${inner}[]`;
  }
  return Object.hasOwn(map, javaType) ? map[javaType] : null;
}

/** Which records the frontend sends and which it receives. Records no endpoint reaches are ignored. */
export function roles(api) {
  const found = new Map();
  const visit = (type, role, seen) => {
    for (const name of typeNames(type)) {
      if (!api.records[name] || seen.has(name)) continue;
      seen.add(name);
      found.set(name, found.has(name) && found.get(name) !== role ? 'both' : role);
      for (const field of api.records[name].fields) visit(field.type, role, seen);
    }
  };
  for (const e of api.endpoints) {
    visit(e.body, 'request', new Set());
    visit(e.returns, 'response', new Set());
  }
  return found;
}

const jackson = (field) => (field?.annotations ?? []).filter((a) => named(a)?.startsWith('Json')).join(' ');

const unboxed = (type) => Object.keys(BOXED).find((p) => BOXED[p] === type) ?? type;
const limits = (field) => field.annotations.filter((a) => ['Size', 'Min', 'Max', 'DecimalMin', 'DecimalMax', 'Pattern', 'Email', 'Positive', 'PositiveOrZero'].includes(named(a))).join(' ');

function fieldChanges(record, role, before, after, records) {
  const received = role !== 'request';
  const sent = role !== 'response';
  const out = [];
  const add = (kind, field, severity, text, extra = {}) => {
    const json = jackson(old.get(field)) || jackson(now.get(field)) ? { json: true } : {};
    out.push({ kind, severity, record, field, role, text: `${record}.${field}: ${text}`, ...json, ...extra });
  };
  const old = new Map(before.fields.map((f) => [f.name, f]));
  const now = new Map(after.fields.map((f) => [f.name, f]));
  const translatable = (type) => tsType(type, Object.fromEntries(Object.keys(records).map((n) => [n, n]))) !== null;
  const check = (field) => {
    if (!translatable(field.type)) add('untranslatable', field.name, 'warning', `the type ${field.type} cannot be translated; update TypeScript by hand`);
  };

  for (const f of before.fields) if (!now.has(f.name)) add('field-removed', f.name, received ? 'breaking' : 'warning', 'removed', { from: f.type });
  for (const f of after.fields) {
    const was = old.get(f.name);
    if (!was) {
      const required = nullability(f) === false && !PRIMITIVES.test(f.type);
      const severity = sent && required ? 'breaking' : sent ? 'warning' : 'safe';
      const note = !sent ? '' : required ? ', and senders must include it' : PRIMITIVES.test(f.type) ? ' (if not sent it becomes 0 or false)' : '';
      add('field-added', f.name, severity, `added (${f.type})${note}`, { to: f.type });
      check(f);
      continue;
    }
    if (jackson(was) !== jackson(f)) {
      add('json-annotation', f.name, 'breaking', `Jackson annotation changed from "${jackson(was) || 'none'}" to "${jackson(f) || 'none'}", so its name or presence in JSON may differ; update TypeScript by hand`);
    }
    if (unboxed(was.type) !== unboxed(f.type)) {
      add('field-retyped', f.name, 'breaking', `type changed from ${was.type} to ${f.type}`, { from: was.type, to: f.type });
      check(f);
    } else {
      const a = nullability(was);
      const b = nullability(f);
      if (a !== b) {
        if (received && b !== false) add('field-nullability', f.name, 'breaking', 'can now be null');
        else if (sent && b === false) add('field-nullability', f.name, 'breaking', 'is now required');
        else add('field-nullability', f.name, 'safe', b === false ? 'is never null now' : 'is no longer required');
      }
    }
    if (limits(was) !== limits(f)) add('field-validation', f.name, 'warning', `validation changed from "${limits(was) || 'none'}" to "${limits(f) || 'none'}"`);
  }

  const removed = before.fields.filter((f) => !now.has(f.name));
  const added = after.fields.filter((f) => !old.has(f.name));
  for (const gone of removed) {
    const same = added.filter((f) => f.type === gone.type);
    if (same.length === 1 && removed.filter((f) => f.type === gone.type).length === 1) {
      add('possible-rename', same[0].name, 'warning', `possibly renamed from ${gone.name}`, { from: gone.name, to: same[0].name });
    }
  }
  return out;
}

const route = (e) => `${e.method} ${e.path.replace(/\{[^}]*\}/g, '{}')}`;
const shape = (e) => `${e.body ?? 'no body'} -> ${e.returns}`;

export function compare(before, after) {
  const changes = [];
  const was = new Map(before.endpoints.map((e) => [route(e), e]));
  const now = new Map(after.endpoints.map((e) => [route(e), e]));
  const endpoint = (kind, severity, e, text) => changes.push({ kind, severity, endpoint: `${e.method} ${e.path}`, text });
  for (const [key, e] of was) {
    if (!now.has(key)) endpoint('endpoint-removed', 'breaking', e, `${e.method} ${e.path} was removed or changed`);
    else if (shape(e) !== shape(now.get(key))) endpoint('endpoint-types', 'breaking', e, `${e.method} ${e.path} changed from ${shape(e)} to ${shape(now.get(key))}`);
  }
  for (const [key, e] of now) if (!was.has(key)) endpoint('endpoint-added', 'safe', e, `${e.method} ${e.path} was added`);

  const oldRoles = roles(before);
  const newRoles = roles(after);
  for (const [name, role] of newRoles) {
    if (before.records[name] && oldRoles.has(name)) changes.push(...fieldChanges(name, role, before.records[name], after.records[name], after.records));
  }
  const known = new Set(before.problems);
  for (const problem of after.problems) changes.push({ kind: 'untranslatable', severity: 'warning', text: known.has(problem) ? `not compared: ${problem}` : `new and not compared: ${problem}` });
  return changes.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}
