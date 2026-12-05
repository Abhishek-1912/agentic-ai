// A scripted "model" that solves the three practice failures, to try the whole pipeline with no key.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const VALIDATION = `        <dependency>
            <groupId>org.springframework.boot</groupId>
            <artifactId>spring-boot-starter-validation</artifactId>
        </dependency>
`;

const SCENARIOS = [
  { when: /findEvery/, cause: 'CategoryRepository has no findEvery(); the method is findAll().', file: 'backend/src/main/java/com/example/shop/category/CategoryService.java', fix: (s) => s.replace('findEvery()', 'findAll()') },
  { when: /toFixd/, cause: 'A number has no toFixd(); the method is toFixed().', file: 'frontend/src/components/RatingStars.tsx', fix: (s) => s.replaceAll('toFixd', 'toFixed') },
  { when: /jakarta\.validation/, cause: 'The validation starter is missing from pom.xml.', file: 'backend/pom.xml', fix: (s) => s.replace('    </dependencies>', `${VALIDATION}    </dependencies>`) },
];

export function createMockModel(project) {
  let scenario;
  let step = 0;
  const use = (name, args) => ({ toolCalls: [{ id: `m${++step}`, name, args }] });
  let written = false;
  return ({ tools, messages }) => {
    scenario ??= SCENARIOS.find((s) => s.when.test(messages[0].content));
    if (tools.some((t) => t.name === 'submit_diagnosis')) {
      return scenario ? use('submit_diagnosis', { cause: scenario.cause, files: [scenario.file] }) : {};
    }
    if (!scenario) return use('give_up', { reason: 'The scripted model only knows the three practice failures.' });
    if (written) return use('run_checks', {});
    written = true;
    return use('write_file', { path: scenario.file, content: scenario.fix(readFileSync(path.join(project, scenario.file), 'utf8')) });
  };
}
