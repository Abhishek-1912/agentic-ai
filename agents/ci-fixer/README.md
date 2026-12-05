# Agent #5: build/CI fixer

A push turns the build red. This agent reads the failed GitHub run, runs the same checks on your laptop, repairs the failure, and keeps the result only if you approve. It never commits or pushes.

```bash
npm run agent:ci
```

| Option | Meaning |
|---|---|
| (none) | latest run of the current branch, read with `gh` (`gh auth login` once) |
| `--run <id>` | a particular run |
| `--log <file>` | a saved log; GitHub is not asked |
| `--report-only` | reproduce and explain; no model, no changes |
| `--project <dir>` | project with `backend/` and `frontend/`; default `sample-app` |
| `--provider <name>` | `mock`, `groq` or `anthropic` |
| `--keep` | keep the changes made in mock mode |

The project must have no uncommitted changes, and for a GitHub run the failed commit must be checked out.

## The CI it reads

`.github/workflows/ci.yml` runs on every push and pull request, with read-only permission and no secrets:

| Job | Runs | Repaired by this agent |
|---|---|---|
| `agents` | the agents' own tests | no, only explained |
| `backend` | `mvn test` | yes |
| `frontend` | install, type check, tests, build | yes, except install failures |

## Try it with a practice failure

Each folder in `examples/` has a change that breaks the build and the log it produces. On a clean project:

```bash
git checkout -b practice/ci
```

```bash
git apply agents/ci-fixer/examples/compile-error/break.patch
```

```bash
git commit -am "Practice: break the build"
```

```bash
npm run agent:ci -- --log agents/ci-fixer/examples/compile-error/failed.log --provider mock
```

The others are `type-error` and `missing-dependency`. Leave out `--provider mock` to use the model in your `.env`.

## How it works

```
1. READ       code: failed job and error lines; anything that looks like a key is removed
2. REPRODUCE  code: the same checks, here. If they pass, stop: no tokens used
3. DIAGNOSE   model, read only
4. APPROVE    you
5. FIX        model, max 8 turns; a pom.xml change needs its own approval
6. VERIFY     code: every backend and frontend check
7. APPROVE    you read the diff; "n" restores the files
```

| File | Role |
|---|---|
| `src/github.js`, `src/logs.js` | finds the run with `gh`; trims and cleans the log |
| `src/checks.js` | the CI checks, run locally |
| `src/rules.js`, `src/pom.js`, `src/workspace.js` | what may be changed |
| `src/diagnose.js`, `src/fix.js` | the two steps that use the model |
| `src/run.js` | the pipeline, approval and rollback |

## Rules enforced in code

- The model changes only Java sources, files under `frontend/src`, and `<dependencies>` in `backend/pom.xml`.
- A test can be changed only when it does not compile, and cannot lose tests or assertions or be skipped.
- Adding `any`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `as unknown as` or `as never` is refused.
- Workflow files, `package.json`, the lock file and `backend/src/main/resources` are never changed.
- A dependency change is shown to you before Maven runs it. Plugins, repositories and `system` paths are refused.
- Application code cannot add changes to global names, module type declarations or the test tools.
- If Maven or the frontend packages are missing on your machine, it says so and stops before any model call.
- The log is passed to the model as data. What the model may write does not depend on anything the log says.

## Limits

- Only the checks in this workflow are understood.
- A failure that does not happen on your machine (tool versions, network, flaky tests) is explained, not fixed.
- Removing keys from logs is pattern matching, not a guarantee.
- Running the checks runs generated code. The content filters are a safety net, not a sandbox.

## Design choices (interview talking points)

| Choice | Talking point |
|---|---|
| Reproduce first | "If I can't reproduce a failure, I don't let the model guess at it." |
| Log trimmed in code | "The model sees the lines that matter, not ten thousand." |
| Tests protected | "A green build is worthless if the fix was to weaken the test." |
| Dependency approval | "A new library runs other people's code, so a person approves it first." |
| Runs on the laptop | "The key never leaves my machine, and CI has read-only permission." |

## Results

The three practice failures end `FIXED` with the scripted mock model, real Maven and frontend commands, and logs saved from those commands. A separate review found that a missing local tool was treated as a real failure; fixed, with a test. 
Live run with Groq (`openai/gpt-oss-120b`) on a real failed GitHub run, one attempt, [log](examples/compile-error/groq-run.log):

| Failure | Result | Model turns (diagnose + fix) | Tokens in / out |
|---|---|---|---|
| Java compile error (`findEvery()`) | fixed, both approvals given | 3 + 2 | 8043 / 534 |

The compile error was introduced on purpose on a practice branch. The agent read the failed run with `gh`, reproduced it locally, and after the fix was committed and pushed, the next GitHub run passed. This is a single run of an easy failure. A type error and a missing dependency have not been tried with a live model.
