// A scripted "model" that solves the two practice changes, to try the whole pipeline with no key.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const FIXES = [
  { when: /possibly renamed from stock/, file: 'frontend/src/components/ProductCard.tsx', fix: (s) => s.replaceAll('product.stock', 'product.quantity') },
  { when: /\/api\/product-categories/, file: 'frontend/src/api/client.ts', fix: (s) => s.replaceAll("'/api/categories'", "'/api/product-categories'") },
];

export function createMockModel(project) {
  let step = 0;
  return ({ messages }) => {
    const scenario = FIXES.find((f) => f.when.test(messages[0].content));
    if (!scenario) return { toolCalls: [{ id: 'm0', name: 'give_up', args: { reason: 'The scripted model only knows the two practice changes.' } }] };
    if (step++ > 0) return { toolCalls: [{ id: `m${step}`, name: 'run_checks', args: {} }] };
    const content = scenario.fix(readFileSync(path.join(project, scenario.file), 'utf8'));
    return { toolCalls: [{ id: 'm1', name: 'write_file', args: { path: scenario.file, content } }] };
  };
}
