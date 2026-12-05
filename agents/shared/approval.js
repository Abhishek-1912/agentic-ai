// Reading the user's answer, the same way in every agent.
import { createInterface } from 'node:readline/promises';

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

/** Asks in the terminal. Without an interactive terminal nothing can be approved. */
export async function askTerminal(question) {
  if (!process.stdin.isTTY) {
    console.log(`${question}\n(no interactive terminal: treated as "no")`);
    return undefined;
  }
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C while a question is open must reach the same handler as everywhere else.
  lines.on('SIGINT', () => interruptFromPrompt());
  try {
    return await lines.question(`\n${question}`);
  } finally {
    lines.close();
  }
}
