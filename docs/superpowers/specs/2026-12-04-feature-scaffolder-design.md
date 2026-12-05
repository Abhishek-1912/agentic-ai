# Agent #2: feature scaffolder (design)

Date: 2026-12-04. Status: waiting for approval.

## Why

Adding a feature to a Spring + React project means a lot of repeated setup: entity, repository, service, controller, DTOs, migration, TypeScript types, API calls, a page. This agent does that setup from a short ticket, following the patterns already in the project. It is also a portfolio piece, so it has to be easy to explain.

## Example ticket

> Add product categories. A category has a unique name. A product can belong to one category, or none. Add an API to list and create categories, a React page for them, and show each product's category.

## Goals

- Turn a ticket into backend, migration and frontend changes that look like the existing code.
- Show the plan first. Nothing is written until the user approves it.
- Finish only when `mvn test`, `npm test` and `npm run build` all pass.
- Work with Groq's free tier, and offline with a mock model.

## Not goals

- No git commits or pull requests by the agent. The user reviews `git diff`.
- No new libraries, and no changes to `pom.xml`, `package.json` or build config.
- No deleting files.
- No new tests for the new feature. Run agent #1 on the new classes afterwards.
- For the example ticket: no editing or deleting categories, no filtering by category.

## It would be a failure if

- an existing migration, config file or unplanned file changed,
- the build went green because a test was removed or weakened,
- a failed run left the project half-changed.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **Plan first, then build file by file** | More code. A bad plan means rejecting it and planning again. Small steps fit the token limit. | **Chosen** by the user |
| One open loop that writes whatever it decides | Simpler, but history grows fast, layers get forgotten and surprises show up only afterwards | Rejected |
| Fixed code templates filled in by the model | Reliable, but does not really learn the project's patterns | Rejected |

## How it works

```
ticket ─▶ 1. PLAN ─▶ 2. APPROVE ─▶ 3. BUILD ─▶ 4. VERIFY ⇄ 5. FIX ─▶ report
```

1. **Plan.** The model gets the ticket and the file list, and may only read files. It ends by calling `submit_plan` with a summary and, for each file: path, `create` or `edit`, purpose, and up to three files to read as examples. The code checks the plan against the rules below and sends problems back to the model.
2. **Approve.** The plan is printed. The user answers `y`, `n`, or types what to change, which goes back to step 1.
3. **Build.** One planned file at a time, in plan order. Each request holds only the ticket, the plan, that file's current content and its example files. The model returns the whole file.
4. **Verify.** The code runs `mvn test`, `npm test` and `npm run build`.
5. **Fix.** On failure the model gets the errors and can read files and rewrite planned files, then step 4 runs again. Limit: 12 model turns. If it needs a file outside the plan it calls `request_file`, and the user is asked.

## Rules enforced in code

- Start only if the project has no uncommitted changes.
- Writable places: `backend/src/main/java`, `backend/src/main/resources/db/migration`, `backend/src/test/java`, `frontend/src`.
- Only files in the approved plan can be written. At most 20.
- Migrations can only be created, with the next version number. Existing ones are read-only.
- Existing tests can be edited only if the plan lists them (a changed constructor needs this). The number of test cases and assertions in an edited test may not go down, and nothing may be skipped or disabled.
- The same blocked-content check as agent #1 applies to everything written.
- Same limits on reading, commands (fixed list, no shell) and environment variables as agent #1.
- If the run fails or is stopped, edited files are restored and new files removed. The attempt is saved in `logs/`.

**Known limit:** building and testing runs generated code. The checks are a safety net, not a sandbox.

## Parts

| Where | What |
|---|---|
| `agents/shared/` | `ai.js` (exists). Move the path rules, command runner, output summaries and logger here so both agents use them. Agent #1's tests must still pass. |
| `agents/scaffolder/src/` | `cli.js`, `planner.js`, `plan-rules.js`, `builder.js`, `fixer.js`, `workspace.js` (backup and restore), `mock.js` |
| `agents/scaffolder/test/` | unit tests with a fake model and temporary project |

Command: `npm run agent:scaffold -- "Add product categories..."`. `--plan-only` stops after the plan and saves it; `--plan <file>` builds a saved plan, after showing it for approval again.

## For the example ticket, done means

- A new `V3` migration; the app starts and Hibernate validation passes.
- `GET` and `POST /api/categories`; a duplicate name is refused.
- Products can be given a category, and responses include its name.
- A categories view reachable from `App.tsx` with a simple tab switch (no router library).
- All three checks pass, and it is checked by hand in the browser.

## Calls made by the builder (change any of these)

- A category is optional on a product, so existing data stays valid.
- Page navigation is a tab switch, to avoid a new library.
- The scaffolder does not write new tests; agent #1 does that.
- The agent leaves changes uncommitted for review.

## Risks

- Groq's free tier: expect a run of many minutes, and a daily token limit that allows only a few full runs.
- Rewriting whole files could drop existing code. The tests catch part of that; the diff review catches the rest.
