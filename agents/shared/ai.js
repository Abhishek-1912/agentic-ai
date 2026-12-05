// ai.js — one function, `chat`, that talks to whichever AI provider is configured.
// Same idea as pr-review-agent's `askAI`, extended with TOOL CALLING.
// Switch providers with AI_PROVIDER in .env: mock | groq | anthropic
//
// The agents only ever see this neutral message format:
//   { role: 'user', content }
//   { role: 'assistant', content, toolCalls: [{ id, name, args }], raw? }
//   { role: 'tool', toolCallId, name, content, isError }
// Each provider adapter translates it to and from that provider's wire format.

export class ContextTooLargeError extends Error {}
/** The model produced something unusable (e.g. a malformed tool call). Asking again usually works. */
export class BadModelOutputError extends Error {}

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const MAX_RETRIES = 6;
const MAX_WAIT_SECONDS = 120;

export function createAI({
  env = process.env,
  provider = env.AI_PROVIDER || 'mock',
  mockModel,
  fetchFn = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onWait = () => {},
} = {}) {
  const net = { fetchFn, sleep, onWait };
  switch (provider.toLowerCase()) {
    case 'mock': {
      if (!mockModel) throw new Error('The mock provider needs a mockModel function.');
      return {
        provider: 'mock',
        model: 'scripted',
        maxInputTokens: Infinity,
        chat: async (request) => reply(await mockModel(request)),
      };
    }
    case 'groq': {
      const apiKey = requireEnv(env, 'GROQ_API_KEY');
      const model = env.GROQ_MODEL || 'openai/gpt-oss-120b';
      const maxOutputTokens = Number(env.AI_MAX_OUTPUT_TOKENS || 3500);
      return {
        provider: 'groq',
        model,
        // Groq's free tier allows only a few thousand tokens per minute, so history gets compacted.
        maxInputTokens: Number(env.AI_MAX_INPUT_TOKENS || 4500),
        chat: (request) => chatGroq({ ...request, apiKey, model, maxOutputTokens, env }, net),
      };
    }
    case 'anthropic': {
      const apiKey = requireEnv(env, 'ANTHROPIC_API_KEY');
      const model = env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
      return {
        provider: 'anthropic',
        model,
        // Large context window. History is never rewritten, so thinking blocks stay valid.
        maxInputTokens: Infinity,
        chat: (request) => chatAnthropic({ ...request, apiKey, model }, net),
      };
    }
    default:
      throw new Error(`Unknown AI_PROVIDER "${provider}". Use mock, groq or anthropic.`);
  }
}

function reply({ text = '', toolCalls = [], usage = { input: 0, output: 0 }, raw }) {
  return { text, toolCalls, usage, message: { role: 'assistant', content: text, toolCalls, raw } };
}

// --- Groq: OpenAI-compatible "chat completions" with `tools`.

export function toOpenAIMessages(system, messages) {
  return [
    { role: 'system', content: system },
    ...messages.map((m) => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
      if (m.role === 'assistant' && m.toolCalls?.length) {
        return {
          role: 'assistant',
          content: m.content || '',
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
          })),
        };
      }
      return { role: m.role, content: m.content };
    }),
  ];
}

async function chatGroq({ system, messages, tools, apiKey, model, maxOutputTokens, env }, net) {
  const body = {
    model,
    temperature: 0.2,
    max_completion_tokens: maxOutputTokens,
    messages: toOpenAIMessages(system, messages),
    tools: tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    })),
    // gpt-oss models "think" before answering; keep that short to save tokens.
    ...(model.includes('gpt-oss') && {
      reasoning_effort: env.GROQ_REASONING_EFFORT || 'low',
      include_reasoning: false,
    }),
  };
  const data = await postWithRetry(GROQ_URL, { Authorization: `Bearer ${apiKey}` }, body, 'Groq', net);
  const choice = data.choices[0];
  if (choice.finish_reason === 'length') {
    throw new BadModelOutputError('The reply was cut off by the output token limit. Write a shorter file.');
  }
  const toolCalls = (choice.message.tool_calls || []).map((c) => {
    try {
      return { id: c.id, name: c.function.name, args: JSON.parse(c.function.arguments || '{}') };
    } catch {
      return { id: c.id, name: c.function.name, args: {}, argsError: 'Arguments were not valid JSON.' };
    }
  });
  return reply({
    text: choice.message.content || '',
    toolCalls,
    usage: { input: data.usage?.prompt_tokens ?? 0, output: data.usage?.completion_tokens ?? 0 },
  });
}

// --- Anthropic Claude: Messages API with `tool_use` / `tool_result` blocks.

export function toAnthropicMessages(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content, is_error: !!m.isError };
      const last = out.at(-1);
      // All results of one assistant turn must go back in a single user message.
      if (last?.role === 'user' && Array.isArray(last.content)) last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant') {
      // `raw` is the untouched content from the API (including thinking blocks): replay it as is.
      const content = m.raw ?? [
        ...(m.content ? [{ type: 'text', text: m.content }] : []),
        ...(m.toolCalls || []).map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args })),
      ];
      out.push({ role: 'assistant', content });
    } else {
      const last = out.at(-1);
      if (last?.role === 'user' && Array.isArray(last.content)) last.content.push({ type: 'text', text: m.content });
      else out.push({ role: 'user', content: m.content });
    }
  }
  return out;
}

async function chatAnthropic({ system, messages, tools, apiKey, model }, net) {
  // Newer models can fall back to another model if a safety classifier declines a request.
  const withFallbacks = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'].includes(model);
  const headers = {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    ...(withFallbacks && { 'anthropic-beta': 'server-side-fallback-2026-07-01' }),
  };
  const body = {
    model,
    max_tokens: 16000,
    system,
    messages: toAnthropicMessages(messages),
    tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
    ...(withFallbacks && { fallbacks: 'default' }),
  };
  const data = await postWithRetry(ANTHROPIC_URL, headers, body, 'Anthropic', net);
  if (data.stop_reason === 'refusal') throw new Error('Anthropic declined this request (stop_reason: refusal).');
  if (data.stop_reason === 'max_tokens') throw new BadModelOutputError('The reply was cut off. Write a shorter file.');
  return reply({
    text: data.content.filter((b) => b.type === 'text').map((b) => b.text).join(''),
    toolCalls: data.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input })),
    usage: { input: data.usage?.input_tokens ?? 0, output: data.usage?.output_tokens ?? 0 },
    raw: data.content,
  });
}

// --- Shared HTTP: retries rate limits and server errors, and names the errors an agent can react to.

async function postWithRetry(url, headers, body, label, { fetchFn, sleep, onWait }) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();

    const text = (await res.text()).replace(/\borg_\w+/g, 'org_…');
    if (res.status === 413) throw new ContextTooLargeError(`${label}: request too large. ${text.slice(0, 300)}`);
    if (res.status === 400 && text.includes('tool_use_failed')) {
      throw new BadModelOutputError('The last tool call was malformed. Call one tool with valid JSON arguments.');
    }
    const retryable = res.status === 429 || res.status >= 500;
    const wait = Number(res.headers.get('retry-after')) || 2 ** attempt;
    if (!retryable || attempt >= MAX_RETRIES || wait > MAX_WAIT_SECONDS) {
      throw new Error(`${label} API error ${res.status}: ${text.slice(0, 600)}`);
    }
    onWait({ status: res.status, seconds: Math.ceil(wait) });
    await sleep(Math.ceil(wait) * 1000 + 500);
  }
}

function requireEnv(env, name) {
  const value = env[name];
  if (!value) throw new Error(`Missing ${name}. Add it to your .env file (see .env.example).`);
  return value;
}
