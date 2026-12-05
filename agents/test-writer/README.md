# Agent #1: test writer

Give it a Java class or a React component. It reads the code, writes tests, **runs them**, reads the failures and fixes the tests until they pass or it hits a limit. It then shows you the test file and keeps it only if you answer `y` (without an interactive terminal the answer is "no"). The live runs below were made before this step existed.

```bash
npm run agent:test-writer -- PricingService
```

```bash
npm run agent:test-writer -- RatingStars
```

No API key? Watch the loop with a scripted model (its first attempt fails on purpose):

```bash
npm run agent:test-writer -- PricingService --provider mock
```

| Option | Meaning |
|---|---|
| `--project <dir>` | a project with `backend/` (Maven) and `frontend/` (Vite). Default `sample-app` |
| `--max-iterations <n>` | model turns per target, default 10 |
| `--provider <name>` | `mock`, `groq` or `anthropic`; default `AI_PROVIDER` from `.env` |
| `--overwrite` | allow replacing an existing test file for the target |

Full logs go to `logs/test-writer/` (`.log` to read, `.jsonl` for the full detail).

## Real runs (Groq `openai/gpt-oss-120b`, free tier)

| Target | Result | Model turns | Tokens in / out | What it had to fix by itself | Log |
|---|---|---|---|---|---|
| `ProductService` (Spring) | 7 tests green | 9 | 31.7k / 4.3k | compile errors from guessed constructors, then Mockito's unnecessary-stubbing errors | [log](examples/ProductService-groq.log) |
| `QuoteCalculator` (React) | 6 tests green | 8 | 16.0k / 2.6k | an unused import that failed the type check, and one malformed tool call | [log](examples/QuoteCalculator-groq.log) |

Most of the wall-clock time on the free tier is waiting out rate limits; the agent does that automatically.

What review of those tests showed: the `ProductService` tests skip the successful `create` and `update` paths, and use `lenient()` stubs to get past strict stubbing. Good first drafts that still need a human reviewer.

## How it works

```
target ──▶ prompt (source + file list + team rules)
              │
              ▼
        ┌──▶ model picks a tool ──▶ guardrails ──▶ list_files / read_file / write_file / run_tests
        │                                                     │
        └──────────── tool result (e.g. test failures) ◀──────┘
              stops when: tests really pass · give_up · iteration limit
```

| File | Role |
|---|---|
| `src/agent.js` | the loop |
| `src/tools.js` | tool definitions and implementations |
| `src/guardrails.js` | path and content rules |
| `src/runner.js` | allowlisted commands and output summaries |
| `src/history.js` | keeps the conversation inside a token budget |
| `../shared/ai.js` | provider adapters (mock, Groq, Anthropic) |

Team conventions go in `<project>/test-rules.md`, in plain English.

## Guardrails (enforced in code, not just asked for in the prompt)

- Writes exactly one file: the target's test file, inside `src/test/java/` or `src/__tests__/`. Production code is hashed before and after to prove it did not change.
- Reads only inside the project; `.env`, `.git`, `node_modules`, build output and symlink escapes are refused.
- Runs only `mvn test -Dtest=<Class>`, `vitest run <file>` and `tsc --noEmit`, without a shell. The model supplies no part of a command.
- API keys are removed from the environment of test runs.
- Rejects "cheating" tests: `@Disabled`, `.skip`, no assertions. A run with zero or skipped tests is not a pass.
- Success is decided from the real test run, never from what the model says.
- A failed attempt is removed from the project (and saved in `logs/`).

**Limit:** running a generated test means running generated code. The content filter and the scrubbed environment are a safety net, **not a sandbox**. On code you do not trust, run the agent in a container.

A green test also only proves the test agrees with the code. Review generated tests before merging them.

## Design choices (interview talking points)

| Choice | Talking point |
|---|---|
| A loop with tools, not one LLM call | "The model gets real feedback from the compiler and test runner and corrects itself. That feedback is what makes it an agent." |
| The harness judges success | "I never trust the model saying 'done'. Only an actual green run with real assertions counts." |
| Guardrails in code | "A prompt is a request; a path check is a guarantee." |
| Narrow tools instead of a shell | "Least privilege: it can write one file and run fixed commands, so a bad model turn has a small blast radius." |
| Errors returned to the model | "A refused or failed tool call becomes input for the next turn instead of crashing the run." |
| History compaction | "Free-tier limits are a few thousand tokens per minute, so I drop stale file versions and old logs and let the model re-read if needed." |
| Provider-neutral AI layer | "The loop speaks one message format; adapters translate for Groq and Anthropic, and a scripted mock makes it testable offline and for free." |
| Iteration limit and cleanup | "Agents need a budget and a safe way to fail." |

## Tests

```bash
npm test
```

They use a fake model, fake HTTP and a temporary project, so they need no key, network or Maven.
