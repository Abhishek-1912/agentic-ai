import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const JAVA = 'backend/src/main/java/com/acme';
export const RECORD = `${JAVA}/ItemResponse.java`;
export const REQUEST = `${JAVA}/ItemRequest.java`;
export const CONTROLLER = `${JAVA}/ItemController.java`;
export const TYPES = 'frontend/src/types.ts';
export const CLIENT = 'frontend/src/api/client.ts';
export const CARD = 'frontend/src/components/Card.tsx';
export const SAMPLE = new URL('../../../sample-app', import.meta.url).pathname.replace(/%20/g, ' ');

export const record = (fields) => `package com.acme;\n\n/** An item, (as returned). */\npublic record ItemResponse(\n        ${fields}) {\n}\n`;
export const request = (fields) => `package com.acme;\n\npublic record ItemRequest(\n        ${fields}) {\n}\n`;
export const controller = (base = '/api/items') => `package com.acme;

@RestController
@RequestMapping("${base}")
public class ItemController {
    public ItemController() {
    }

    @GetMapping
    public List<ItemResponse> list(@RequestParam(required = false) String search) {
        return null;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ItemResponse create(@Valid @RequestBody ItemRequest request) {
        return null;
    }
}
`;

export const types = `// Mirrors the backend DTOs.
export interface Item {
  id: number;
  // how many are left
  stock: number;
  label: string | null;
}

export interface NewItem {
  label: string;
}
`;
export const client = `import type { Item, NewItem } from '../types';

export function listItems(search = ''): Promise<Item[]> {
  const query = search ? \`?search=\${search}\` : '';
  return request<Item[]>(\`/api/items\${query}\`);
}

export function addItem(item: NewItem): Promise<Item> {
  return request<Item>('/api/items', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}
`;

export function put(root, file, content) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

export const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export function fakeProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'apisync-test-'));
  const files = {
    [RECORD]: record('Long id,\n        int stock,\n        String label'),
    [REQUEST]: request('@NotBlank @Size(max = 80) String label'),
    [CONTROLLER]: controller(),
    [TYPES]: types,
    [CLIENT]: client,
    [CARD]: "import type { Item } from '../types';\n\nexport function Card({ item }: { item: Item }) {\n  return <p>{item.stock}</p>;\n}\n",
    'frontend/src/test-setup.ts': '\n',
    'contract-map.json': '{ "ItemResponse": "Item", "ItemRequest": "NewItem" }\n',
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
