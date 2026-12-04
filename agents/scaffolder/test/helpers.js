import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const widgetTest = `package com.acme;
class WidgetTest {
  @Test void one() { assertThat(new Widget("a")).isNotNull(); }
  @Test void two() { assertThat(1).isEqualTo(1); }
}
`;

export function fakeProject(extra = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'scaffold-test-'));
  const files = {
    'backend/pom.xml': '<project/>\n',
    'backend/src/main/resources/db/migration/V1__a.sql': 'CREATE TABLE a (id INT);\n',
    'backend/src/main/resources/db/migration/V2__b.sql': 'CREATE TABLE b (id INT);\n',
    'backend/src/main/java/com/acme/Widget.java': 'package com.acme;\nclass Widget { Widget(String n) {} }\n',
    'backend/src/test/java/com/acme/WidgetTest.java': widgetTest,
    'frontend/package.json': '{}\n',
    'frontend/vite.config.ts': 'export default {};\n',
    'frontend/src/App.tsx': 'export function App() { return null; }\n',
    'frontend/src/test-setup.ts': '\n',
    '.env': 'SECRET=1\n',
    ...extra,
  };
  for (const [file, content] of Object.entries(files)) put(root, file, content);
  return root;
}

export function put(root, file, content) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

export const MIG = 'backend/src/main/resources/db/migration';
export const JAVA = 'backend/src/main/java/com/acme';
export const entry = (p, action = 'create', reads = []) => ({ path: p, action, purpose: 'x', reads });
export const planOf = (...files) => ({ summary: 'do it', files });
export const call = (name, args = {}) => ({ toolCalls: [{ id: `${name}-${Math.random()}`, name, args }] });
