import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** A tiny throwaway project, so tests never touch the real sample app. */
export function fakeProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'agent-test-'));
  const files = {
    'backend/src/main/java/com/acme/MathService.java': 'package com.acme;\nclass MathService {}\n',
    'frontend/src/components/Badge.tsx': 'export function Badge() { return null; }\n',
    'frontend/src/utils/format.ts': 'export const f = 1;\n',
    '.env': 'SECRET=1\n',
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

export const goodJavaTest = `package com.acme;
class MathServiceTest {
  @Test void adds() { assertThat(2).isEqualTo(2); }
}
`;

export const mavenPass = { exitCode: 0, output: '[INFO] Results:\n[INFO] \n[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0\n[INFO] BUILD SUCCESS' };
export const mavenFail = { exitCode: 1, output: '[INFO] Results:\n[ERROR] Failures: \n[ERROR]   MathServiceTest.adds:3 \nexpected: 3\n but was: 2\n[ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0' };
