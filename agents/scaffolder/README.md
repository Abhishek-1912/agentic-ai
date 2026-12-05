# Agent #2: feature scaffolder

Give it a short ticket. It plans which files to create and edit, waits for your approval, writes them one at a time following your project's patterns, runs every check and fixes what fails. At the end it shows the changes and keeps them only if you approve.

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
ticket ─▶ 1. PLAN ─▶ 2. APPROVE ─▶ 3. BUILD ─▶ 4. VERIFY ⇄ 5. FIX ─▶ 6. APPROVE ─▶ report
          read-only   you           one file      fixed        max 12 turns  you review;
                                    at a time     commands     else roll back "n" undoes
```

| File | Role |
|---|---|
| `src/run.js` | the pipeline and rollback |
| `src/planner.js` | looks around read-only, submits a plan |
| `src/plan-rules.js` | what a plan may touch |
| `src/workspace.js` | the only way to write; rules and undo |
| `src/builder.js` | one file per fresh, small conversation |
| `../shared/class-map.js` | lists the project's Java classes for each Java file |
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
- A green build is still undone unless you approve the changes.
- A failed run, Ctrl+C, `kill` or closing the terminal puts the project back.

**Limit:** building and testing runs generated code. These checks are a safety net, not a sandbox. Counting tests and assertions stops obvious weakening, not a subtly wrong assertion, so review the diff.

## Design choices (interview talking points)

| Choice | Talking point |
|---|---|
| Plan, then build | "For changes across many files a human approves the plan first, and the plan then limits what the agent can touch." |
| One conversation per file | "Each request holds only what that file needs, so it fits small token limits and doesn't drift." |
| A class list in every Java request | "Small context made the model guess a package name. A compact list of real classes and constructors fixed the cause without sending whole files." |
| A single write path | "Rules and rollback live in one object, so no step can skip them." |
| Baseline check first | "If the build is already broken I stop, so the agent never 'fixes' unrelated code." |
| Tests it cannot weaken | "Agents will happily delete a failing test. Mine can't." |
| Success decided by the build | "Done means four real commands pass, not that the model says so." |

## Live runs (Groq free tier, "product categories" ticket)

| Run | Result |
|---|---|
| 1 and 2 | stopped by the daily token limit at files 3 and 5; project restored |
| 3 | all 18 files written (about 63k tokens), backend did not compile after 12 fix turns; project restored |
| 4, with the class list | **passed**: 18 files, one type error fixed in 3 turns, 36.4k tokens in and 8.0k out ([log](examples/categories-groq.log)) |

Run 3 invented a package (`com.example.shop.exception`) and misused a record it had never been shown. The class list was added because of that.

The plan used in these runs came from a live planning run and was then edited by hand: three new test files removed, `ProductRequest` and `ProductServiceTest` added. The agent now refuses new test files itself.

## What the green build missed

Found by calling the running app after run 4. The agent's output is committed unedited; the first three gaps were then fixed in review, with tests, in a separate commit.

| Gap | Effect |
|---|---|
| `CategoryController` has no `@Valid` | an empty name is saved; a missing name gives a 500 error |
| Duplicate check is case-sensitive | "Audio" and "audio" can both exist |
| `CategoryPage` ignores load errors and uses `as any` | a failed request shows an empty list; one type check is bypassed |
| No tests for the new category code | by design; that is the test writer's job |

**Lesson:** passing checks only prove what the existing tests cover. Review the diff and try the feature.

## Known gaps in the agent

- A wildcard import such as `import java.io.*;` gets past the Java content filter.
- A run stopped with Ctrl+C restores the project but does not save the half-written attempt.
- A dangling symlink committed inside a writable folder would be followed when a file is created.
- Without an interactive terminal it plans before answering "no".
- Typing "yes please" counts as a change request.
- A failed build starts again from the first file; there is no resume.

## Tests

```bash
npm test
```
