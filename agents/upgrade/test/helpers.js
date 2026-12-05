import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const POM = 'backend/pom.xml';
export const PROPS = 'backend/src/main/resources/application.properties';
export const SQL = 'backend/src/main/resources/db/migration/V1__init.sql';
export const REQUEST = 'backend/src/main/java/com/acme/ReviewRequest.java';
export const SERVICE = 'backend/src/main/java/com/acme/ItemService.java';
export const API_TEST = 'backend/src/test/java/com/acme/ItemApiTest.java';
export const MOCK_TEST = 'backend/src/test/java/com/acme/ItemMockTest.java';

export const OLD_IMPORT = 'org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc';
export const NEW_IMPORT = 'org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc';

export const dependency = (groupId, artifactId, extra = '') =>
  `        <dependency>\n            <groupId>${groupId}</groupId>\n            <artifactId>${artifactId}</artifactId>\n${extra}        </dependency>\n`;
const boot = (artifactId, extra) => dependency('org.springframework.boot', artifactId, extra);
export const TEST_SCOPE = '            <scope>test</scope>\n';

export const SHAPE = [boot('spring-boot-starter-web'), dependency('org.flywaydb', 'flyway-core'), dependency('com.h2database', 'h2', '            <scope>runtime</scope>\n'), boot('spring-boot-starter-test', TEST_SCOPE)];

export const pom = (dependencies = SHAPE, version = '3.5.16') => `<?xml version="1.0" encoding="UTF-8"?>
<project>
    <parent>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-parent</artifactId>
        <version>${version}</version>
    </parent>
    <dependencies>
${dependencies.join('')}    </dependencies>
    <build>
        <plugins>
        </plugins>
    </build>
</project>
`;

export const record = (components = '@NotBlank @Size(max = 80) String author,\n        @Min(1) @Max(5) int rating') =>
  `package com.acme;\n\npublic record ReviewRequest(\n        ${components}) {\n}\n`;
export const apiTest = `package com.acme;\n\nimport ${OLD_IMPORT};\n\n@AutoConfigureMockMvc\nclass ItemApiTest {\n    @Test\n    void works() { assertEquals(1, 1); }\n}\n`;
export const mockTest = 'package com.acme;\n\nimport org.springframework.boot.test.mock.mockito.MockBean;\n\nclass ItemMockTest {\n    @MockBean ItemService service;\n\n    @Test\n    void mocked() { assertNotNull(service); }\n}\n';
export const service = 'package com.acme;\n\npublic class ItemService {\n}\n';

export function put(root, file, content) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

export const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** A committed project shaped like sample-app. A file given as null is left out. */
export function fakeProject({ pom: xml = pom(), files = {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'upgrade-test-'));
  const all = {
    [POM]: xml,
    [PROPS]: 'spring.datasource.url=jdbc:h2:mem:acme\nspring.h2.console.enabled=true\n',
    [SQL]: 'CREATE TABLE item (id BIGINT);\n',
    [REQUEST]: record(),
    [SERVICE]: service,
    [API_TEST]: apiTest,
    'frontend/src/types.ts': 'export type A = string;\n',
    'upgrade-probes.json': '[]\n',
    '.env': 'SECRET=1\n',
    '.gitignore': '.env\n',
    ...files,
  };
  for (const [file, content] of Object.entries(all)) if (content !== null) put(root, file, content);
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'start');
  return root;
}

let n = 0;
export const call = (name, args = {}) => ({ toolCalls: [{ id: `c${++n}`, name, args }] });
