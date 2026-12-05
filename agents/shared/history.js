// Keeps a conversation under a token budget by blanking out old, bulky content.
// The model can always call a tool again to get it back.

const ELIDED = '[removed to save tokens; call the tool again if you need it]';
const OUTPUT_TOOLS = ['run_tests', 'run_checks'];
const WRITE_TOOLS = ['write_file', 'write_test'];

export const estimateTokens = (value) => Math.ceil(JSON.stringify(value).length / 4);

export function compact(messages, maxTokens) {
  if (estimateTokens(messages) <= maxTokens) return messages;
  const copy = structuredClone(messages);
  const lastWrite = copy.findLastIndex((m) => m.toolCalls?.some((c) => WRITE_TOOLS.includes(c.name)));
  const lastTurn = copy.findLastIndex((m) => m.role === 'assistant');

  const lastPlan = copy.findLastIndex((m) => m.toolCalls?.some((c) => c.name === 'submit_plan'));

  const shrinkers = [
    // 1. Old versions of written files: only the newest one matters.
    (m, i) => i !== lastWrite && m.toolCalls?.forEach((c) => WRITE_TOOLS.includes(c.name) && (c.args.content = ELIDED)),
    // Old free-text replies and rejected plans.
    (m, i) => i < lastTurn && m.role === 'assistant' && m.content?.length > ELIDED.length && (m.content = ELIDED),
    (m, i) => i !== lastPlan && m.toolCalls?.forEach((c) => c.name === 'submit_plan' && (c.args = { summary: ELIDED, files: [] })),
    // 2. Old test output, then old file reads. Results of the current turn are kept.
    (m, i) => i < lastTurn && m.role === 'tool' && OUTPUT_TOOLS.includes(m.name) && (m.content = ELIDED),
    (m, i) => i < lastTurn && m.role === 'tool' && m.content.length > ELIDED.length && (m.content = ELIDED),
  ];

  for (const shrink of shrinkers) {
    for (let i = 0; i < copy.length; i++) {
      shrink(copy[i], i);
      if (estimateTokens(copy) <= maxTokens) return copy;
    }
  }
  // 3. Still too big: the newest results themselves are too long. Keep the start of each.
  for (let keep = 4000; keep >= 500; keep = Math.floor(keep / 2)) {
    for (const m of copy) if ((m.role === 'tool' || m.role === 'assistant') && m.content?.length > keep) m.content = `${m.content.slice(0, keep)}\n…(shortened to fit)`;
    if (estimateTokens(copy) <= maxTokens) return copy;
  }
  return copy;
}
