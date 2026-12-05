// Reading the user's answer, the same way in every agent.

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
