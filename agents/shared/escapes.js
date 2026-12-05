// Ways of silencing the compiler instead of fixing what it found.
const ESCAPES = [
  [/@ts-(ignore|expect-error|nocheck)/g, 'a @ts- comment'],
  [/\bas\s+(?:unknown\s+as\b|never\b)/g, 'a forced cast ("as unknown as" or "as never")'],
  [/:\s*any\b|\bas\s+any\b|<\s*any\b|\bany\s*\[\]|[,|&]\s*any\s*(?=[>,|&)\]])/g, 'the type "any"'],
];

const count = (text, pattern) => text.match(pattern)?.length ?? 0;

/** What `after` silences that `before` did not. */
export const addedEscapes = (before, after) => ESCAPES.filter(([pattern]) => count(after, pattern) > count(before, pattern)).map(([, what]) => what);
