import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const SRC = 'backend/src/main/java/com/acme';
export const WIDGET = `${SRC}/Widget.java`;
export const NEW_TEST = 'backend/src/test/java/com/acme/WidgetBugTest.java';
export const REACT = 'frontend/src/components/Page.tsx';
export const REACT_TEST = 'frontend/src/__tests__/PageBug.test.tsx';

export function put(root, file, content) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

export function fakeProject({ git = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'bugfix-test-'));
  const files = {
    'backend/pom.xml': '<project/>\n',
    'backend/src/main/resources/db/migration/V1__a.sql': 'CREATE TABLE a (id INT);\n',
    [WIDGET]: Array.from({ length: 30 }, (_, i) => `// widget line ${i + 1}`).join('\n') + '\n',
    [`${SRC}/Other.java`]: 'package com.acme;\nclass Other {}\n',
    [`${SRC}/Third.java`]: 'package com.acme;\nclass Third {}\n',
    [`${SRC}/Fourth.java`]: 'package com.acme;\nclass Fourth {}\n',
    'backend/src/test/java/com/acme/WidgetTest.java': 'package com.acme;\nclass WidgetTest {\n  @Test void a() { assertThat(1).isEqualTo(1); }\n}\n',
    [REACT]: 'export function Page() {\n  return null;\n}\n',
    'frontend/src/test-setup.ts': '\n',
    '.env': 'SECRET=1\n',
  };
  for (const [file, content] of Object.entries(files)) put(root, file, content);
  if (git) {
    const run = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
    put(root, '.gitignore', '.env\n');
    run('init', '-q');
    run('add', '-A');
    run('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'start');
  }
  return root;
}

let n = 0;
export const call = (name, args = {}) => ({ toolCalls: [{ id: `c${++n}`, name, args }] });

export const javaTest = `package com.acme;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;
class WidgetBugTest {
  @Test void shows() { assertThat(new Widget()).isNotNull(); }
}
`;

export const diagnosis = { cause: 'Widget does not check null.', evidence: [{ file: WIDGET, line: 12 }], files: [WIDGET], test: NEW_TEST };

export const mavenFail = { exitCode: 1, output: '[ERROR] com.acme.WidgetBugTest.shows -- Time elapsed: 0.1 s <<< ERROR!\njava.lang.NullPointerException: boom\n\tat com.acme.Widget.go(Widget.java:12)\n\n[INFO] Results:\n[ERROR] Errors:\n[ERROR]   WidgetBugTest.shows:5 » NullPointer boom\n[ERROR] Tests run: 1, Failures: 0, Errors: 1, Skipped: 0\n' };
export const mavenPass = { exitCode: 0, output: '[INFO] Results:\n[INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0\n' };
