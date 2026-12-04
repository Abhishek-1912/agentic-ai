// What the user sees before anything is written.
export function formatPlan(plan) {
  const files = plan.files.map((f) => `  ${f.action.padEnd(6)} ${f.path}\n         ${f.purpose}`);
  return `\nPLAN: ${plan.summary}\n\n${files.join('\n')}\n\n${plan.files.length} file(s).`;
}

/** Anything that is not clearly yes or no is treated as a change request. Silence means no. */
export function parseAnswer(text) {
  const answer = (text ?? '').trim();
  if (/^y(es)?$/i.test(answer)) return { decision: 'yes' };
  if (/^(n|no)?$/i.test(answer)) return { decision: 'no' };
  return { decision: 'revise', feedback: answer };
}
