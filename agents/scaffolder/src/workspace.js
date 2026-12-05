// The scaffolder's write rules on top of the shared write-with-undo.
import { createWorkspace as create } from '../../shared/workspace.js';
import { isTestFile, MAX_FILES, validateExtraEntry } from './plan-rules.js';

export { requireCleanGit } from '../../shared/workspace.js';

export const createWorkspace = (project, plan) => create(project, plan, { isTestFile, maxFiles: MAX_FILES, validateExtra: validateExtraEntry });
