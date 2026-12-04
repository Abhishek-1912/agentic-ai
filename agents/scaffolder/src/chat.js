// One model turn, with the recoverable problems handled the same way everywhere.
import { BadModelOutputError, ContextTooLargeError } from '../../shared/ai.js';
import { compact } from '../../shared/history.js';

export function createChat(ai, log, usage = { input: 0, output: 0 }) {
  let budget = ai.maxInputTokens;
  /** Returns the reply (already appended to `messages`), or null if the turn should simply be retried. */
  return async function turn({ system, messages, tools }) {
    let response;
    try {
      response = await ai.chat({ system, messages: compact(messages, budget), tools });
    } catch (error) {
      if (error instanceof ContextTooLargeError && budget > 1500 && budget !== Infinity) {
        budget = Math.floor(budget * 0.7);
        log('note', { text: `Request too large; compacting history to ~${budget} tokens.` });
        return null;
      }
      if (error instanceof BadModelOutputError) {
        log('note', { text: error.message });
        messages.push({ role: 'user', content: error.message });
        return null;
      }
      throw error;
    }
    usage.input += response.usage.input;
    usage.output += response.usage.output;
    log('model', { text: response.text, tools: response.toolCalls.map((c) => c.name), usage: response.usage });
    messages.push(response.message);
    return response;
  };
}

export const toolResult = (call, result) => ({ role: 'tool', toolCallId: call.id, name: call.name, content: result.content, isError: !!result.isError });
