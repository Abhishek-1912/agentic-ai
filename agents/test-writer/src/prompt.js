import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const GUIDES = {
  java: `Stack: Java 17, Spring Boot 3.5, JUnit 5, Mockito, AssertJ, MockMvc (spring-boot-starter-test).
- Services: plain unit tests with @ExtendWith(MockitoExtension.class), @Mock and @InjectMocks. No Spring context.
- Controllers: @WebMvcTest with MockMvc; mock collaborators with @MockitoBean (org.springframework.test.context.bean.override.mockito.MockitoBean).
- Compare BigDecimal with isEqualByComparingTo. Do not leave unused Mockito stubs (strict stubs fail the test).
- Declare the same package as the class under test.`,
  react: `Stack: React 19, TypeScript, Vitest, React Testing Library, @testing-library/user-event, jest-dom (already set up).
- Import { describe, it, expect, vi, beforeEach } from 'vitest'.
- Query by role, label or text, as a user would. Use findBy* or waitFor for async updates.
- Mock modules that call the network with vi.mock, using the path relative to the test file.`,
};

export function systemPrompt(target) {
  return `You are a test-writing agent. You write tests for one target and keep working until they pass.
Workflow: read the files the target depends on, write the test file, call run_tests, read the failures, fix the file, run again.
Rules:
- Production code is read-only. You can only write the test file named in the task.
- Test real behaviour: happy path, edge cases and errors. 4 to 8 focused tests, under 150 lines.
- Never weaken or delete a correct assertion just to get green. If the production code is wrong, call give_up and explain.
- Do not guess APIs: read the file that defines them.
- Always act through a tool call.
${GUIDES[target.kind]}`;
}

export function taskPrompt(project, target, files) {
  const source = readFileSync(path.join(project, target.sourcePath), 'utf8');
  // Team rules, like in pr-review-agent: plain English, versioned with the project.
  const rulesFile = path.join(project, 'test-rules.md');
  const rules = existsSync(rulesFile) ? `\nTeam testing rules:\n${readFileSync(rulesFile, 'utf8')}` : '';
  const related = files.filter((f) => f.startsWith(`${target.moduleDir}/`) && f !== target.sourcePath);
  const importHint = target.importPath ? `\nFrom the test file, import the target from '${target.importPath}'.` : '';
  return `Write tests for ${target.name}.
Test file to write: ${target.testPath}${importHint}
${rules}
Other source files in this module:
${related.join('\n')}

Source of ${target.sourcePath}:
\`\`\`
${source}\`\`\``;
}
