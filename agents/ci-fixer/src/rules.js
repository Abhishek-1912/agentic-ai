// Which files a diagnosis may name and the fix may change.
import { existsExactly, isProtected, isTestFile, resolveInside } from '../../shared/paths.js';
import { POM } from './pom.js';

// Not backend/src/main/resources: configuration and SQL can make the application run things.
const SOURCE = /^(backend\/src\/(?:main|test)\/java\/.+\.java|frontend\/src\/.+\.(?:ts|tsx|css))$/;

function plain(project, file) {
  try {
    return typeof file === 'string' && resolveInside(project, file).relative === file;
  } catch {
    return false;
  }
}

export function validateTarget(project, file, brokenTests) {
  if (!plain(project, file)) return [`${file}: not a plain relative path inside the project.`];
  if (file !== POM) {
    if (!SOURCE.test(file)) return [`${file}: only Java sources, frontend/src and ${POM} can be changed.`];
    if (isTestFile(file) && !brokenTests.includes(file)) return [`${file}: a test can be changed only when it does not compile. Fix the code it tests.`];
    if (isProtected(file)) return [`${file}: this is a configuration file and cannot be changed.`];
  }
  if (!existsExactly(project, file)) return [`${file}: name an existing file, spelled exactly.`];
  return [];
}
