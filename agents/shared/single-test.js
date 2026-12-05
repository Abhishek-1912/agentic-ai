// Running one test file, or the type check. The model supplies no part of either command.
import path from 'node:path';

/** Allowlist: the command is built here from the target. The model supplies no part of it. */
export function buildCommand(project, target) {
  const cwd = path.join(project, target.moduleDir);
  if (target.kind === 'java') {
    if (!/^[A-Za-z_][\w.]*$/.test(target.testClass)) throw new Error(`Unsafe test class name: ${target.testClass}`);
    return { file: 'mvn', args: ['-B', '-ntp', 'test', `-Dtest=${target.testClass}`], cwd };
  }
  const testFile = target.testPath.slice(`${target.moduleDir}/`.length);
  return { file: process.execPath, args: ['node_modules/vitest/vitest.mjs', 'run', testFile], cwd };
}

/** Vitest does not check types, so a green React test is also type-checked (otherwise `npm run build` could break). */
export function typecheckCommand(project, target) {
  return { file: process.execPath, args: ['node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false'], cwd: path.join(project, target.moduleDir) };
}
