// The bug fixer's write rules on top of the shared write-with-undo. It starts with the new test only.
import { createWorkspace } from '../../shared/workspace.js';
import { isTestFile } from '../../shared/paths.js';
import { MAX_FILES, validateSource } from './rules.js';

export const workspaceFor = (project, testPath) =>
  createWorkspace(project, { files: [{ path: testPath, action: 'create' }] }, { isTestFile, maxFiles: MAX_FILES, validateExtra: (root, entry) => validateSource(root, entry?.path) });
