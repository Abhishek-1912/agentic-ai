import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const SERVICE = 'backend/src/main/java/com/acme/ItemService.java';
export const JAVA_TEST = 'backend/src/test/java/com/acme/ItemServiceTest.java';
export const CARD = 'frontend/src/components/Card.tsx';
export const CARD_TEST = 'frontend/src/__tests__/Card.test.tsx';
export const POM = 'backend/pom.xml';

export const dependency = (artifact, extra = '') => `        <dependency>\n            <groupId>org.example</groupId>\n            <artifactId>${artifact}</artifactId>\n${extra}        </dependency>\n`;

export const pom = `<?xml version="1.0" encoding="UTF-8"?>
<project>
    <parent>
        <artifactId>parent</artifactId>
        <version>1.0.0</version>
    </parent>
    <dependencies>
        <!-- the web layer -->
${dependency('web')}    </dependencies>
    <build>
        <plugins>
        </plugins>
    </build>
</project>
`;

export const service = 'package com.acme;\n\npublic class ItemService {\n    int total() { return count(); }\n}\n';
export const card = 'export function Card() {\n  return <p>hello</p>;\n}\n';
export const cardTest = "import { expect, test } from 'vitest';\n\ntest('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n";

export function put(root, file, content) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

export const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export function fakeProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'cifix-test-'));
  const files = {
    [SERVICE]: service,
    [JAVA_TEST]: 'package com.acme;\n\nclass ItemServiceTest {\n    @Test\n    void totals() { assertEquals(1, 1); }\n}\n',
    [CARD]: card,
    [CARD_TEST]: cardTest,
    [POM]: pom,
    'backend/src/main/resources/application.properties': 'a=1\n',
    'frontend/src/test-setup.ts': '\n',
    'frontend/package.json': '{}\n',
    '.github/workflows/ci.yml': 'name: CI\n',
    '.env': 'SECRET=1\n',
    '.gitignore': '.env\n',
  };
  for (const [file, content] of Object.entries(files)) put(root, file, content);
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'start');
  return root;
}

let n = 0;
export const call = (name, args = {}) => ({ toolCalls: [{ id: `c${++n}`, name, args }] });
