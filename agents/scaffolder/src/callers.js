// A cheap safety check on plans: if a Java class is edited, who else constructs it?
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { posix, walk } from '../../shared/paths.js';

export function unlistedCallers(project, plan) {
  const planned = new Set(plan.files.map((f) => f.path));
  const classes = plan.files.filter((f) => f.action === 'edit' && f.path.endsWith('.java')).map((f) => path.posix.basename(f.path, '.java'));
  if (classes.length === 0) return [];
  return walk(path.join(project, 'backend/src'))
    .map((full) => posix(path.relative(project, full)))
    .filter((file) => file.endsWith('.java') && !planned.has(file))
    .sort()
    .flatMap((file) => {
      const source = readFileSync(path.join(project, file), 'utf8');
      return classes.filter((name) => new RegExp(`\\bnew\\s+${name}\\s*\\(`).test(source)).map((uses) => ({ file, uses }));
    });
}
