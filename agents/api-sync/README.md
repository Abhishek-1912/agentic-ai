# Agent #4: API contract sync

The frontend's types and URLs are copied from the backend by hand. This agent finds what changed in the Java API, updates the TypeScript types, repairs the code that broke, and keeps the result only if you approve.

```bash
npm run agent:sync
```

| Option | Meaning |
|---|---|
| `--base <ref>` | compare the backend with this commit or branch; default `HEAD` (your uncommitted work) |
| `--report-only` | show what changed and change nothing; needs no key |
| `--project <dir>` | project with `backend/` and `frontend/`; default `sample-app` |
| `--provider <name>` | `mock`, `groq` or `anthropic` |
| `--keep` | keep the changes made in mock mode |

`frontend/` must have no uncommitted changes. The backend may. The agent never commits.

## Try it

The practice changes edit the backend only, so no commit or extra branch is needed. With a clean project:

```bash
git apply agents/api-sync/examples/rename-field/change.patch
```

```bash
npm run agent:sync -- --report-only
```

```bash
npm run agent:sync -- --provider mock
```

Undo the practice change afterwards:

```bash
git checkout -- sample-app
```

Leave out `--provider mock` to use the model in your `.env`. The second practice change, `examples/change-url`, moves a URL.

## How it works

```
1. COMPARE  code: Java at --base and now ─▶ changes marked breaking / warning / safe
2. APPROVE  you
3. TYPES    code: edits only the affected lines of types.ts
4. CHECK    type check, tests, build, and every URL in client.ts against the controllers
5. FIX      model, max 10 turns, only if step 4 failed
6. APPROVE  you read the diff; "n" restores the frontend
```

| File | Role |
|---|---|
| `src/java.js`, `src/snapshot.js` | records and endpoints, from disk or a git ref |
| `src/compare.js` | what changed and how much it matters |
| `src/types.js` | edits `types.ts` |
| `src/urls.js`, `src/check.js` | URL check and frontend checks |
| `src/fix.js`, `src/workspace.js` | the model's loop and what it may write |
| `src/run.js` | the pipeline, approval and rollback |

`<project>/contract-map.json` says which Java record is which TypeScript interface. A record without an entry is reported and not written.

## Rules enforced in code

- The backend is only read. The model writes only existing files under `frontend/src`, and never `types.ts`.
- Adding `any`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `as unknown as` or `as never` is refused.
- Existing tests cannot lose tests or assertions, or be skipped.
- Nothing is written before you answer `y`; the frontend checks must already pass.
- When Java does not say whether a field can be `null`, you are asked. Only a clear `n` means it cannot.
- Rejected, failed or interrupted runs restore the frontend.

## Limits

- Reads records and `@RestController` mappings written like the sample app's. What it cannot read is reported.
- A URL or method built in an unusual way in `client.ts`, or one that may belong to a mapping the reader could not read, is reported as "could not check". If no call can be read, the result says URLs were not checked.
- A field with a Jackson (`@Json...`) annotation is not written; a change to the annotation is reported as breaking. Class-level Jackson settings are not seen.
- The build check writes into a temporary folder, so it cannot overwrite project files.
- A change of meaning under the same name and type (euros to cents) cannot be seen.
- `x!` can hide a new `null`; read the diff.
- Running the checks runs generated code. The content filters are a safety net, not a sandbox.

## Design choices (interview talking points)

| Choice | Talking point |
|---|---|
| Compare in code | "What changed can be calculated exactly, so no model is involved." |
| Types first, then the compiler | "I update the types and let the compiler list what broke." |
| A separate URL check | "A moved URL is invisible to TypeScript, so I check it myself." |
| No escape hatches | "The model can't silence the compiler with `any`." |
| Zero-token path | "If nothing in the frontend breaks, the model is never called." |

## Results

Both practice changes pass end to end with the scripted mock model and the real frontend commands.

Live run with Groq (`openai/gpt-oss-120b`), one attempt, [log](examples/rename-field-groq-run.log):

| Practice change | Result | Model turns | Tokens in / out |
|---|---|---|---|
| rename `stock` to `quantity` | synced; both approvals given | 2 | 2155 / 427 |

The code updated `types.ts`, the type check found the one broken line, and the model changed it to `quantity`, not to the `inStock` that the compiler suggested. This is a single run of an easy change. The URL change has not been tried with a live model.

The first real run of the URL change failed: the model was told which URL had gone but not the new one. Fixed, with a test.

A separate review of the finished branch found cases the agent got wrong without saying so, such as a skipped endpoint, a field written inside a nested type, and Windows line endings. Each was fixed with a test that failed first.
