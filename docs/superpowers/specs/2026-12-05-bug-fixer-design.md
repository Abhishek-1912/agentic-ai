# Agent #3: bug fixer (design)

Date: 2026-12-05. Status: waiting for approval.

## Why

A developer gets a stack trace, finds the cause, fixes it and adds a test so it does not come back. This agent does that loop for the sample app, backend and frontend. It must prove its fix, and it is a portfolio piece, so it has to be easy to explain.

## Input

A text file with the error: a Java stack trace, a failing test's output, or a React error from the browser console. A sentence about what the user was doing may be added.

```bash
npm run agent:fix -- --error bug.txt
```

## Goals

- Find the cause and say it in a few lines, pointing at file and line.
- Write a new test that fails because of the bug, before touching any source file.
- Fix the source until that test and every other check passes.
- Work with Groq's free tier (aim: under 30k tokens a run) and offline with a mock model.

## Not goals

- Several bugs in one run.
- Changing migrations, `pom.xml`, `package.json` or other config.
- Starting the app or collecting logs itself.
- Commits or pull requests by the agent. The user reviews `git diff`.

## It would be a failure if

- the fix counts as done without a test that failed first,
- an existing test was changed, removed or skipped,
- a failed run left the project half-changed.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Reproduce first, then fix** | More steps; some bugs cannot be reproduced in a test | **Chosen** by the user |
| B. One open tool loop | Less code, but it can claim a fix it never reproduced, and history outgrows the token limit | Rejected |
| C. Diagnosis only | Safe and cheap, but the user still does the fix | Rejected |

## How it works

```
error ─▶ 1. DIAGNOSE ─▶ 2. REPRODUCE ─▶ 3. APPROVE ─▶ 4. FIX ─▶ report
          read-only       new test,        you          until all
                          must fail                     checks pass
```

1. **Diagnose.** Code picks the project files and line numbers out of the error and shows those lines to the model, which may read more but write nothing. It ends with `submit_diagnosis`: the cause, the evidence, up to three source files to change, and the path of the new test.
2. **Reproduce.** The model writes that one test file. Code runs only that test. It counts as reproduced when the test compiles, runs and fails, and, if the error names an exception or message, the failure shows it. Three attempts, then stop and report the diagnosis.
3. **Approve.** The user sees the cause, the test and its failure, and answers `y`, `n`, or says what is wrong (back to step 1).
4. **Fix.** The model rewrites the listed source files. The new test is frozen. Code runs the new test, then all four checks. Limit: 8 model turns. Another source file needs the user's permission.
5. **Review.** When every check passes, the user sees the diff and answers `y` to keep it or `n` to undo it (added 2026-12-05 at the user's request).
6. **End.** An approved test and fix stay, uncommitted. Otherwise the project is restored and the attempt is saved in `logs/`.

## Rules enforced in code

- Start only with no uncommitted changes in the project.
- No existing test file can be written. The one new test goes under `backend/src/test/java` or `frontend/src/__tests__`.
- Source changes only under `backend/src/main/java` and `frontend/src`, only to files in the approved diagnosis or allowed by the user.
- The blocked-content and skipped-test checks from the other agents apply.
- Fixed commands, no shell, scrubbed environment, as before.
- If checks already fail at the start, that is shown, not refused: the bug may be the reason. Success still needs everything green.

**Known limits:** the new test runs generated code before the approval step; the filters are a safety net, not a sandbox. A passing test shows this error is gone, not that the fix is the best one.

## Parts

| Where | What |
|---|---|
| `agents/shared/` | Move what both agents need from the scaffolder (file writing with undo, chat budget, approval prompt, checks). Existing tests must still pass. |
| `agents/bug-fixer/src/` | `cli.js`, `run.js`, `trace.js` (reads the error), `diagnose.js`, `reproduce.js`, `fix.js`, `mock.js` |
| `agents/bug-fixer/examples/` | two practice bugs, each a patch that breaks the sample app plus the error text |

## Practice bugs

| Bug | Side | Error |
|---|---|---|
| Listing products fails for a product without a category (null check removed in `ProductService`) | Java | `NullPointerException` |
| Categories page crashes for a product without a category (`?.` removed in `CategoryPage`) | React | `TypeError: Cannot read properties of undefined` or `null` |

`main` stays working: the patch is applied and committed on a throwaway branch to practise.

## Done means

- Both practice bugs pass end to end with the mock model, and unit tests cover each rule.
- At least one is fixed by a live Groq run, and the result is recorded honestly either way.

## Calls made by the builder (change any of these)

- Input is a file, not pasted text.
- Approval comes after the failing test, so you judge a proven bug.
- One new test file per run; existing tests are never edited.
- The practice bugs are made on purpose, and the README says so.
