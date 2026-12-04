// What the user sees before anything is written.
export function formatPlan(plan, callers = []) {
  const files = plan.files.map((f) => `  ${f.action.padEnd(6)} ${f.path}\n         ${f.purpose}`);
  const check = callers.map((c) => `  ${c.file} constructs ${c.uses} but is not in the plan`);
  const warning = check.length ? `\n\nCHECK: if a constructor changes, these will stop compiling:\n${check.join('\n')}` : '';
  return `\nPLAN: ${plan.summary}\n\n${files.join('\n')}\n\n${plan.files.length} file(s).${warning}`;
}

/** Anything that is not clearly yes or no is treated as a change request. Silence means no. */
export function parseAnswer(text) {
  const answer = (text ?? '').trim();
  if (/^y(es)?$/i.test(answer)) return { decision: 'yes' };
  if (/^(n|no)?$/i.test(answer)) return { decision: 'no' };
  return { decision: 'revise', feedback: answer };
}

/** Ctrl+C typed while a question is open: restore if a run is writing, otherwise just stop. */
export function interruptFromPrompt(signals = process, exit = process.exit) {
  if (signals.listenerCount('SIGINT') > 0) signals.emit('SIGINT');
  else exit(130);
}
