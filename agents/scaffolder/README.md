# Agent #2: feature scaffolder

Give it a short ticket. It plans which files to create and edit, waits for your approval, writes them one at a time following your project's patterns, then runs every check and fixes what fails.

```bash
npm run agent:scaffold -- "Add product categories. A category has a unique name."
```

No API key? Watch the whole pipeline with a scripted model (its first version has a type error on purpose):

```bash
npm run agent:scaffold -- demo --provider mock
```

| Option | Meaning |
|---|---|
| `--plan-only` | make and save a plan, write nothing |
| `--plan <file>` | build a saved plan (you approve it again) |
| `--project <dir>` | project with `backend/` and `frontend/`; default `sample-app` |
| `--provider <name>` | `mock`, `groq` or `anthropic` |
| `--keep` | keep the files written in mock mode |

The project must have no uncommitted changes. The agent never commits: review with `git diff`.

## How it works

```
ticket ─▶ 1. PLAN ─▶ 2. APPROVE ─▶ 3. BUILD ─▶ 4. VERIFY ⇄ 5. FIX ─▶ report
          read-only   you           one file      fixed        max 12 turns,
                                    at a time     commands     else roll back
```

| File | Role |
|---|---|
| `src/run.js` | the pipeline and rollback |
| `src/planner.js` | looks around read-only, submits a plan |
| `src/plan-rules.js` | what a plan may touch |
| `src/workspace.js` | the only way to write; rules and undo |
| `src/builder.js` | one file per fresh, small conversation |
| `src/verify.js` | `mvn test`, Vitest, type check, build |
| `src/fixer.js` | the fix loop |

## Rules enforced in code

- Writes only files in the approved plan, only under `backend/src/main/java`, the migration folder, `backend/src/test/java` and `frontend/src`. At most 20.
- Existing migrations are read-only; new ones take the next version number.
- No changes to `pom.xml`, `package.json` or build config, and nothing is deleted.
- No new test files (that is agent #1's job); existing tests can be edited if the plan lists them.
- An existing test file cannot end up with fewer tests or assertions, or with skipped tests.
- Blocks code that runs processes, touches files, reads environment variables or opens connections, including H2's SQL equivalents.
- Needing another file during the fix loop means asking you.
- A failed run, Ctrl+C, `kill` or closing the terminal puts the project back.

**Limit:** building and testing runs generated code. These checks are a safety net, not a sandbox. Counting tests and assertions stops obvious weakening, not a subtly wrong assertion, so review the diff.

## Design choices (interview talking points)

| Choice | Talking point |
|---|---|
| Plan, then build | "For changes across many files a human approves the plan first, and the plan then limits what the agent can touch." |
| One conversation per file | "Each request holds only what that file needs, so it fits small token limits and doesn't drift." |
| A single write path | "Rules and rollback live in one object, so no step can skip them." |
| Baseline check first | "If the build is already broken I stop, so the agent never 'fixes' unrelated code." |
| Tests it cannot weaken | "Agents will happily delete a failing test. Mine can't." |
| Success decided by the build | "Done means four real commands pass, not that the model says so." |

## Tests

```bash
npm test
```
