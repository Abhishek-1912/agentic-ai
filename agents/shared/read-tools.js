// The two read-only tools every agent offers.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveInside } from './paths.js';

const MAX_FILE_CHARS = 8000;
const MAX_ENTRIES = 80;

export const text = (description) => ({ type: 'string', description });
export const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

export function readTools(project) {
  return {
    definitions: [
      { name: 'list_files', description: 'List files under a folder of the project.', parameters: schema({ dir: text('Relative folder, e.g. backend/src/main/java') }, ['dir']) },
      { name: 'read_file', description: 'Read one project file.', parameters: schema({ path: text('Relative file path') }, ['path']) },
    ],

    list_files({ dir }) {
      const { full, relative } = resolveInside(project, dir || '.');
      const found = [];
      const walk = (folder, prefix) => {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
          if (found.length >= MAX_ENTRIES) return;
          if (/^(\.|node_modules$|target$|dist$)/.test(entry.name)) continue;
          const name = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) walk(path.join(folder, entry.name), name);
          else found.push(name);
        }
      };
      walk(full, relative === '.' ? '' : relative);
      return { content: found.join('\n') || '(empty)' };
    },

    read_file({ path: requested }) {
      const { full, relative } = resolveInside(project, requested);
      if (!existsSync(full) || !statSync(full).isFile()) return { content: `No such file: ${relative}`, isError: true };
      const body = readFileSync(full, 'utf8');
      return { content: body.length > MAX_FILE_CHARS ? `${body.slice(0, MAX_FILE_CHARS)}\n…(truncated)` : body };
    },
  };
}
