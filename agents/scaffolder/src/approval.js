// What the user sees before anything is written.
export function formatPlan(plan, callers = []) {
  const files = plan.files.map((f) => `  ${f.action.padEnd(6)} ${f.path}\n         ${f.purpose}`);
  const check = callers.map((c) => `  ${c.file} constructs ${c.uses} but is not in the plan`);
  const warning = check.length ? `\n\nCHECK: if a constructor changes, these will stop compiling:\n${check.join('\n')}` : '';
  return `\nPLAN: ${plan.summary}\n\n${files.join('\n')}\n\n${plan.files.length} file(s).${warning}`;
}

export { interruptFromPrompt, parseAnswer } from '../../shared/approval.js';
