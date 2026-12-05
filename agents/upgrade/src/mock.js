// A scripted "model" that solves the practice case, to try the whole pipeline with no key.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const OLD = 'org.springframework.boot.test.mock.mockito.MockBean';
const NEW = 'org.springframework.test.context.bean.override.mockito.MockitoBean';

export function createMockModel(project) {
  let step = 0;
  let file;
  let written = false;
  const use = (name, args) => ({ toolCalls: [{ id: `m${++step}`, name, args }] });
  return ({ messages }) => {
    const opening = messages[0].content;
    if (!written) file = /^--- (backend\/src\/test\/java\/\S*MockTest\.java)$/m.exec(opening)?.[1];
    if (!file || (!written && !opening.includes('mockito'))) return use('give_up', { reason: 'The scripted model only knows the @MockBean practice case.' });
    if (written) return use('run_checks', {});
    written = true;
    const source = readFileSync(path.join(project, file), 'utf8');
    return use('write_file', { path: file, content: source.replace(OLD, NEW).replaceAll('@MockBean', '@MockitoBean') });
  };
}
