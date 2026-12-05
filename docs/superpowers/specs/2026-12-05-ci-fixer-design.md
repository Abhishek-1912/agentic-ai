# Agent #5: build/CI fixer (design)

Date: 2026-12-05. Status: approved.

## Why

When a push turns the build red, someone has to dig through a long log to find the one line that matters. This agent reads the failed GitHub run, finds the real error, repairs it on the developer's laptop, and proves the repair by running the same checks. It differs from the bug fixer: that one starts from an error in a running program; this one starts from a project that does not compile or pass its checks.

## Use

```bash
npm run agent:ci                       # latest failed run of the current branch
npm run agent:ci -- --run 123456       # a particular run
npm run agent:ci -- --log failed.log   # a saved log, no GitHub needed
npm run agent:ci -- --report-only      # explain the failure, change nothing
```

## Goals

- Add CI to this repository: GitHub runs the agent tests, backend tests, frontend type check, tests and build on every push and pull request.
- Pick the failed check and the relevant log lines in code.
- Reproduce the failure locally before any model call.
- Repair with the model, with approval before the fix and again after reading the diff.
- Work with Groq's free tier, and offline with a mock model.

## Not goals

- Running the agent inside GitHub, or opening pull requests (a possible later step).
- Committing or pushing. The agent only reads from GitHub.
- Repairing the agents' own code, workflow files, or GitHub settings. These are explained, not changed.
- Editing `package.json` or the lock file: npm problems are explained, with the command to try.

## It would be a failure if

- the build turns green because a check was weakened: a test removed or skipped, a compiler error silenced, a step disabled,
- the agent changes code for a failure it could not reproduce,
- a new library, plugin or repository gets run without the user seeing it first,
- a failed or rejected run leaves the project half-changed,
- text inside a log is treated as an instruction.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Run on the laptop, read the failed run with `gh`** | key stays local, same approval style as agents 1–4, easy to debug; started by hand | **chosen** |
| B. Run inside GitHub and open a pull request | best demo; needs the key as a repository secret in a public repository, slow to test | later, perhaps |
| C. A workflow comments the cause, the laptop repairs | two things to build | rejected |

## How it works

1. **Start.** `sample-app/` has no uncommitted changes. For a GitHub run, the checked-out commit must be the commit that failed.
2. **Read the log (code).** Find the failed job and step, which map to one of our checks. Keep the error lines, cut the rest, and remove anything that looks like a key.
3. **Reproduce (code).** Run that check locally. If it passes, report that the failure is probably in the CI environment (versions, network, workflow) and stop. No tokens are used.
4. **Diagnose (model, read only).** State the cause and the files to change.
5. **Approve.** `y` continues.
6. **Fix (model, at most 8 turns).** Rerun the failed check until it passes.
7. **Verify (code).** Every backend and frontend check must pass.
8. **Review.** Show the diff. `y` keeps it; anything else restores the files. The user commits and pushes.

## What the model may change

| File | Rule |
|---|---|
| `backend/src/main`, `frontend/src` | existing files, and only after the first approval |
| existing test files | only if a compiler error is in them (never for a failed assertion); they cannot lose tests or assertions or gain skips |
| `backend/pom.xml` | only entries inside `<dependencies>`; no plugins, repositories or build settings; the user approves that diff **before** Maven runs it |
| everything else | never |

The rules of the other agents also apply: no `any`, `@ts-ignore` or forced casts, and no code that starts processes, reads files or the environment, or opens connections.

## Practice failures

Each is a patch with a saved log: a Java compile error, a TypeScript type error, and a dependency removed from `pom.xml`.

## Code and tests

`agents/ci-fixer/`, reusing the AI layer, approval, workspace with undo, and review. Tests are written first and need no key, network, Maven or GitHub. Done means all three practice failures pass with the mock model and real commands, and one real red run on GitHub is repaired live with Groq and recorded honestly.

## Limits

- Only the checks defined in this repository's workflow are understood.
- A flaky failure that does not happen locally is reported, not fixed.
- Running the checks runs generated code. The filters are a safety net, not a sandbox.

## Left to the builder

File layout inside the folder, exact messages, prompt wording, and how the log is trimmed.

## Interview talking points

- "Finding the failed step is plain code; the model only sees the lines that matter."
- "If I can't reproduce a failure, I don't let the model guess at it."
- "A green build is worthless if the fix was to delete the test, so that is blocked in code."
- "A new dependency runs other people's code, so a person approves it first."
