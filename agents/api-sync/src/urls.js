// A changed URL is invisible to the TypeScript compiler, so the calls in client.ts are checked against the controllers.
const VAR = '\u0001';

function skipLiteral(code, i) {
  const quote = code[i];
  for (i++; i < code.length && code[i] !== quote; i++) if (code[i] === '\\') i++;
  return i + 1;
}

/** The arguments of the call whose "(" is at `open`. */
function callArgs(code, open) {
  const args = [];
  let from = open + 1;
  for (let i = open, depth = 0; i < code.length; i++) {
    if (`'"\``.includes(code[i])) i = skipLiteral(code, i) - 1;
    else if ('([{'.includes(code[i])) depth++;
    else if (')]}'.includes(code[i])) {
      if (--depth === 0) return [...args, code.slice(from, i)].map((a) => a.trim());
    } else if (code[i] === ',' && depth === 1) {
      args.push(code.slice(from, i));
      from = i + 1;
    }
  }
  return args;
}

/** The HTTP method of a call, or null when the options do not say it plainly. */
function methodOf(options) {
  if (!options) return 'GET';
  if (!options.startsWith('{')) return null;
  const parts = callArgs(options, 0);
  if (parts.some((p) => p.startsWith('...') || p === 'method')) return null;
  const method = parts.find((p) => /^method\s*:/.test(p));
  return method ? (method.match(/^method\s*:\s*['"`](\w+)['"`]$/)?.[1].toUpperCase() ?? null) : 'GET';
}

export function clientCalls(source) {
  // Blank out comments but keep line numbers.
  const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, (m) => m.replace(/[^\n]/g, ' '));
  const calls = [];
  const unchecked = [];
  for (const match of code.matchAll(/(?<!function\s+)(?<![\w.])(request|fetch)\s*(?:<[^()]*>)?\s*\(/g)) {
    const [url = '', options = ''] = callArgs(code, match.index + match[0].length - 1);
    const line = code.slice(0, match.index).split('\n').length;
    const literal = url.match(/^(['"`])([\s\S]*)\1$/);
    if (!literal) {
      if (!(match[1] === 'fetch' && url === 'url')) unchecked.push(line); // the helper's own fetch(url)
      continue;
    }
    if (!literal[2].startsWith('/')) {
      unchecked.push(line);
      continue;
    }
    const method = methodOf(options);
    if (!method) {
      unchecked.push(line);
      continue;
    }
    calls.push({ method, url: literal[2], line });
  }
  return { calls, unchecked };
}

/** A `${…}` that fills a whole segment is a path variable; one glued to a segment starts the query. */
function segments(url) {
  const marked = url.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, VAR).split('?')[0];
  return marked.split('/').filter(Boolean).map((s) => (s === VAR ? VAR : s.split(VAR)[0]));
}

function matches(call, endpoint) {
  const mine = segments(call.url);
  const theirs = endpoint.path.split('/').filter(Boolean);
  return call.method === endpoint.method && mine.length === theirs.length
    && theirs.every((part, i) => /^\{.*\}$/.test(part) || part === mine[i]);
}

const under = (call, prefix) => {
  const mine = segments(call.url);
  return prefix.split('/').filter(Boolean).every((part, i) => /^\{.*\}$/.test(part) || part === mine[i]);
};

const missing = (calls, endpoints) => calls.filter((call) => !endpoints.some((e) => matches(call, e)));

/** Calls that may belong to a mapping the Java reader did not understand. They cannot be judged. */
export const unjudged = (calls, endpoints, unread = []) => missing(calls, endpoints).filter((call) => unread.some((p) => under(call, p)));

export const unmatched = (calls, endpoints, unread = []) =>
  missing(calls, endpoints)
    .filter((call) => !unread.some((p) => under(call, p)))
    .map((call) => `client.ts:${call.line} ${call.method} ${call.url} has no matching controller mapping.`);
