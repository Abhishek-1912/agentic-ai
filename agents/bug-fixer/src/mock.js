// A scripted "model" that solves the two practice bugs, to try the whole pipeline with no key.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const SERVICE = 'backend/src/main/java/com/example/shop/product/ProductService.java';
const PAGE = 'frontend/src/components/CategoryPage.tsx';

export const SCENARIOS = {
  java: {
    diagnosis: {
      cause: 'ProductService.toResponse reads the category without checking that the product has one.',
      evidence: [],
      files: [SERVICE],
      test: 'backend/src/test/java/com/example/shop/product/NoCategoryBugTest.java',
    },
    test: `package com.example.shop.product;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest
class NoCategoryBugTest {

    @Autowired
    private ProductService productService;

    @Test
    void productsWithoutACategoryCanBeListed() {
        assertThat(productService.list(null)).isNotEmpty().allSatisfy(p -> assertThat(p.category()).isNull());
    }
}
`,
    fix: (source) => source.replace('categoryResponse = new CategoryResponse(cat.getId(), cat.getName());', 'categoryResponse = cat == null ? null : new CategoryResponse(cat.getId(), cat.getName());'),
  },
  react: {
    diagnosis: {
      cause: 'CategoryPage reads the name of a category that a product may not have.',
      evidence: [],
      files: [PAGE],
      test: 'frontend/src/__tests__/NoCategoryBug.test.tsx',
    },
    test: `import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CategoryPage } from '../components/CategoryPage';
import { listCategories, listProducts } from '../api/client';

vi.mock('../api/client', () => ({ listCategories: vi.fn(), listProducts: vi.fn(), createCategory: vi.fn() }));

it('shows a product that has no category', async () => {
  vi.mocked(listCategories).mockResolvedValue([]);
  vi.mocked(listProducts).mockResolvedValue([
    { id: 1, name: 'Stand', description: '', price: 1, discountPercent: 0, finalPrice: 1, stock: 1, inStock: true, averageRating: 0, reviewCount: 0 },
  ]);
  render(<CategoryPage />);
  expect(await screen.findByText(/Stand – Uncategorized/)).toBeInTheDocument();
});
`,
    fix: (source) => source.replace('(p.category as Category).name', "p.category?.name ?? 'Uncategorized'"),
  },
};

export function createMockModel(project) {
  let n = 0;
  let scenario;
  let written = false;
  const call = (name, args = {}) => ({ toolCalls: [{ id: `mock-${++n}`, name, args }] });
  return ({ tools, messages }) => {
    const names = tools.map((t) => t.name);
    scenario ??= SCENARIOS[/CategoryPage|\.tsx/.test(messages[0].content.split('Project files:')[0]) ? 'react' : 'java'];
    if (names.includes('submit_diagnosis')) return call('submit_diagnosis', scenario.diagnosis);
    if (names.includes('write_test')) return call('write_test', { content: scenario.test });
    if (written) return call('run_checks');
    written = true;
    const [file] = scenario.diagnosis.files;
    return call('write_file', { path: file, content: scenario.fix(readFileSync(path.join(project, file), 'utf8')) });
  };
}
