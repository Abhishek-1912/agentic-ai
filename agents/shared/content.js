// Checks on code the model wants to write. `kind` is 'java', 'react' (any TypeScript) or 'sql'.

// Running generated code means running generated code, so block the obvious escape hatches.
// This is a safety net, not a sandbox.
const FORBIDDEN = {
  java: [/Runtime\s*\.\s*getRuntime/, /ProcessBuilder/, /System\s*\.\s*(getenv|exit)/, /java\.nio\.file/, /java\.io\.File/, /java\.io\.\*/, /\b(FileReader|FileWriter|FileInputStream|FileOutputStream|RandomAccessFile)\b/, /java\.net\./],
  react: [/child_process/, /process\s*\.\s*(env|exit|binding)/, /from\s+['"](node:|fs['"/])/, /\brequire\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/, /import\s*\(\s*['"](node:|fs)/, /\bfetch\s*\(\s*[`'"](https?:)?\/\//],
  // H2 can run Java and read or write files from SQL. Match single words anywhere (comments and strings
  // included), because SQL lets comments stand between keywords. IMMEDIATE blocks statements built from strings.
  sql: [/\b(ALIAS|TRIGGER|AGGREGATE|RUNSCRIPT|SCRIPT|BACKUP|LINKED|LINK_SCHEMA|IMMEDIATE)\b|\bFILE_\w+|\bCSV(READ|WRITE)\b|\$\$/i],
};

const SKIPPED = {
  java: /@Disabled|@Enabled\w+|assumeTrue|assumeFalse|Assumptions\./,
  react: /\b(it|test|describe)\s*\.\s*(skip|only|todo|skipIf|runIf)\b|\bx(it|describe)\s*\(/,
};

const TESTS = {
  java: /@(Test|ParameterizedTest|RepeatedTest|TestFactory)\b/g,
  react: /(?<![.\w])(it|test)(\.each)?\s*[([`]/g,
};

const ASSERTIONS = {
  java: /\bassert\w*\s*\(|\bverify\w*\s*\(|andExpect\s*\(/g,
  react: /\bexpect\s*\(/g,
};

/** Commented-out tests must not count. */
const uncommented = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const count = (patterns, kind, text) => uncommented(text).match(patterns[kind])?.length ?? 0;

export const forbiddenPatterns = (kind, text) => FORBIDDEN[kind]?.filter((pattern) => pattern.test(text)) ?? [];
export const forbiddenPattern = (kind, text) => forbiddenPatterns(kind, text)[0];
export const skipsTests = (kind, text) => !!SKIPPED[kind]?.test(uncommented(text));
export const countTests = (kind, text) => count(TESTS, kind, text);
export const countAssertions = (kind, text) => count(ASSERTIONS, kind, text);
