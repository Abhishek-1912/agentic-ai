// A scripted "model" for trying the whole pipeline with no key. Its first version has a type error on purpose.
export const MOCK_FILE = 'frontend/src/utils/slug.ts';

const body = (type) => `/** "Home Office" -> "home-office" */
export function slug(name: string): ${type} {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
`;

export function createMockModel() {
  let n = 0;
  const call = (name, args = {}) => ({ toolCalls: [{ id: `mock-${++n}`, name, args }] });
  let fixWritten = false;
  return ({ tools }) => {
    const names = tools.map((t) => t.name);
    if (names.includes('submit_plan')) {
      return call('submit_plan', { summary: 'Mock demo: add a slug helper.', files: [{ path: MOCK_FILE, action: 'create', purpose: 'Turn a name into a URL slug', reads: [] }] });
    }
    if (!names.includes('run_checks')) return call('write_file', { content: body('number') });
    if (fixWritten) return call('run_checks');
    fixWritten = true;
    return call('write_file', { path: MOCK_FILE, content: body('string') });
  };
}
