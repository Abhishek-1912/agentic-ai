# Feature Scaffolder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agent that turns a short ticket into approved, verified changes across the Spring backend, Flyway migrations and React frontend.

**Architecture:** Plan → human approval → build one file per fresh model conversation → run all checks → fix loop. A workspace object is the only way to write, so rules and rollback live in one place. Path, command and logging code moves from agent #1 into `agents/shared/`.

**Tech Stack:** Node.js ES modules, `node --test`, the existing `agents/shared/ai.js`; target project is Spring Boot 3.5 / Java 17 / Maven and React / TypeScript / Vite / Vitest.

**Spec:** [docs/superpowers/specs/2026-12-04-feature-scaffolder-design.md](../specs/2026-12-04-feature-scaffolder-design.md)

## Global Constraints

- Node 22 or newer. No npm dependencies for the agents.
- Writable roots only: `backend/src/main/java`, `backend/src/main/resources/db/migration`, `backend/src/test/java`, `frontend/src`.
- At most 20 files in a plan. Fix loop limit: 12 model turns.
- Existing migrations are read-only. No deleting files. No changes to `pom.xml`, `package.json` or build config.
- The agent never commits to git.
- Commands are built in code and run without a shell, with `KEY|TOKEN|SECRET|PASSWORD` variables removed.
- Never read or print `.env`.

## Review Focus

- Ctrl+C in the middle of a run: the project must be restored.
- Model wraps a file in Markdown code fences: the fences are removed before writing.
- No terminal to answer the approval question (piped input): treated as "no", nothing written.
- A migration that uses H2's `CREATE ALIAS`, `RUNSCRIPT`, `FILE_READ` or `CSVWRITE` (these run code or touch files): rejected.
- Checks already failing before the run: stop at once and say so, instead of "fixing" unrelated errors.

## Files

```
agents/shared/    ai.js (exists)  paths.js  content.js  exec.js  log.js  read-tools.js
agents/scaffolder/src/   cli.js run.js planner.js plan-rules.js workspace.js builder.js verify.js fixer.js approval.js format.js mock.js
agents/scaffolder/test/  helpers.js plan-rules.test.js workspace.test.js agent.test.js
agents/scaffolder/README.md
```

---

### Task 1: Move shared code out of agent #1

**Files:** Create `agents/shared/{paths,content,exec,log,read-tools}.js`. Modify `agents/test-writer/src/{guardrails,runner,tools,logger,targets}.js`.

**Produces:**
- `paths.js`: `class GuardrailError`, `resolveInside(root, requested) -> {full, relative}`, `walk(dir) -> string[]`
- `content.js`: `forbiddenPattern(kind: 'java'|'react'|'sql', text) -> RegExp|undefined`, `skipsTests(kind, text) -> boolean`, `countTests(kind, text) -> number`, `countAssertions(kind, text) -> number`
- `exec.js`: `scrubEnv(env)`, `runCommand({file,args,cwd}) -> {exitCode, output, timedOut}`, `summarizeMaven(output)`, `summarizeVitest(output)` (both `-> {testsRun, skipped, details}`), `clip(text, max=2200)`
- `log.js`: `createLogger(dir, name, format, print) -> log(type, data)` with `log.base`
- `read-tools.js`: `readTools(project) -> {definitions, list_files, read_file}` with agent #1's current limits (80 entries, 8000 characters)

- [ ] **Step 1:** Move the code. `guardrails.js` and `runner.js` keep exporting what agent #1's tests import.
- [ ] **Step 2:** Add the `sql` patterns: `/CREATE\s+ALIAS|RUNSCRIPT|FILE_READ|FILE_WRITE|CSVWRITE|CSVREAD|LINK_SCHEMA/i`.
- [ ] **Step 3:** Run `npm test`. Expected: 28 pass, 0 fail, with no test file changed.
- [ ] **Step 4:** Run `npm run agent:test-writer -- RatingStars --provider mock`. Expected: `PASSED`.
- [ ] **Step 5:** Commit `Move shared agent code into agents/shared`.

### Task 2: Plan rules

**Files:** Create `agents/scaffolder/src/plan-rules.js`, `test/plan-rules.test.js`, `test/helpers.js`.

**Produces:** Plan shape `{summary: string, files: [{path, action: 'create'|'edit', purpose: string, reads: string[]}]}`; `validatePlan(project, plan) -> string[]` (empty means valid); `isTestFile(path) -> boolean`; `isMigration(path) -> boolean`.

- [ ] **Step 1:** Write failing tests on a temporary project holding `V1__a.sql`, `V2__b.sql`, one Java class and `App.tsx`:
  - `acceptsAValidPlan`: creating `V3__add_categories.sql`, creating a class, editing `App.tsx` → `[]`
  - `rejectsEditingAnExistingMigration`, `rejectsWrongMigrationNumber` (`V2__x.sql` or `V5__x.sql` as create) → message matches `/migration/i`
  - `rejectsFilesOutsideWritableRoots`: `backend/pom.xml`, `frontend/package.json`, `frontend/vite.config.ts`, `.env`, `../x.ts`, `frontend/src/test-setup.ts`
  - `rejectsWrongAction`: create on an existing file, edit on a missing one
  - `rejectsTooManyDuplicateOrEmpty`: 21 files, the same path twice, no files
  - `rejectsBadReads`: more than 3, `.env`, or a missing file not created earlier in the plan
  - `rejectsOtherFileTypes`: `frontend/src/a.json`
- [ ] **Step 2:** Run `npm test`. Expected: the new tests fail.
- [ ] **Step 3:** Implement. Allowed extensions: `.java .sql .ts .tsx .css`. Several new migrations must be numbered consecutively after the highest existing one.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `Add scaffolder plan rules`.

### Task 3: Workspace (the only way to write)

**Files:** Create `agents/scaffolder/src/workspace.js`, `test/workspace.test.js`.

**Consumes:** `content.js`, `paths.js`, `validatePlan`, `isTestFile`.

**Produces:** `requireCleanGit(project)` (throws; uses `git status --porcelain -- .`); `createWorkspace(project, plan) -> {write(path, content) -> string[] problems, addFile(entry) -> string[] problems, restore(), changed() -> string[], attempt() -> {[path]: content}, missing() -> string[]}`.

- [ ] **Step 1:** Failing tests:
  - `writesOnlyPlannedFiles`: an unplanned path returns a problem and nothing appears on disk
  - `stripsMarkdownFences`: writing "```java\nclass A {}\n```" stores `class A {}\n`
  - `existingTestsCannotLoseTestsOrAssertions`: edit that drops a `@Test`, drops an `assertThat`, or adds `@Disabled` is refused; a constructor-argument change is accepted
  - `blocksDangerousContent`: Java `ProcessBuilder`; SQL `CREATE ALIAS`
  - `restorePutsEverythingBack`: edited file has original bytes, created file is gone, `attempt()` still holds the new content
  - `refusesADirtyProject`: temporary git repo with an uncommitted file → throws `/uncommitted/`
- [ ] **Step 2:** Run `npm test`. Expected: new tests fail.
- [ ] **Step 3:** Implement. Originals are captured before the first write to each file.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `Add scaffolder workspace with rollback`.

### Task 4: Planner and approval

**Files:** Create `src/planner.js`, `src/approval.js`; add tests to `test/agent.test.js`.

**Produces:** `makePlan({ai, project, ticket, previous?, feedback?, log, maxTurns = 10}) -> plan` (throws if no valid plan in time); tools `list_files`, `read_file`, `submit_plan(summary, files)`; `formatPlan(plan) -> string`; `parseAnswer(text) -> {decision: 'yes'|'no'|'revise', feedback?}`.

- [ ] **Step 1:** Failing tests: `returnsAValidPlan`; `sendsRuleProblemsBackToTheModel` (first plan edits `V1`, second is valid → second returned); `givesUpAfterMaxTurns`; `parsesAnswers`: `y`/`yes` → yes, `''`/`n`/`no`/`undefined` → no, `add a description field` → revise with that feedback.
- [ ] **Step 2:** Run, expect failure. **Step 3:** Implement. The planning prompt includes `test-rules.md` if present and tells the model that changing a constructor or record means listing the tests that call it. **Step 4:** Run, expect pass.
- [ ] **Step 5:** Commit `Add scaffolder planner and approval`.

### Task 5: Builder

**Files:** Create `src/builder.js`; add tests.

**Produces:** `buildFiles({ai, project, ticket, plan, workspace, log}) -> {usage}`. One fresh conversation per file, one tool `write_file(content)` (the path is fixed by the code), 3 attempts per file, then throws. The request holds the ticket, the plan list, the file's current content if editing, and its `reads` as they are on disk now.

- [ ] **Step 1:** Failing tests: `writesEveryPlannedFileInOrder`; `laterFilesSeeEarlierOnes` (the second request contains the first file's new content); `retriesWithTheRejectionReason`; `failsAfterThreeBadAttempts`.
- [ ] **Step 2–4:** Run (fail), implement, run (pass).
- [ ] **Step 5:** Commit `Add scaffolder builder`.

### Task 6: Verify and fix

**Files:** Create `src/verify.js`, `src/fixer.js`; add tests.

**Produces:**
- `verify({project, execute = runCommand}) -> {passed, stage?, summary}`; runs in order, stopping at the first failure: `mvn -B -ntp test`, `node node_modules/vitest/vitest.mjs run`, `node node_modules/typescript/bin/tsc --noEmit --pretty false`, `node node_modules/vite/bin/vite.js build`
- `fixErrors({ai, project, ticket, plan, workspace, failure, check, approveFile, log, maxTurns = 12}) -> {passed, turns, usage}`; tools `list_files`, `read_file`, `write_file(path, content)`, `run_checks`, `request_file(path, action, reason)`, `give_up(reason)`; history compacted with agent #1's `compact`

- [ ] **Step 1:** Failing tests: `verifyStopsAtTheFirstFailingStage`; `fixerLoopsUntilChecksPass`; `fixerStopsAtTwelveTurns`; `requestedFileNeedsApproval` (refused → write still rejected; approved → write accepted); `requestedFileStillObeysPlanRules` (`backend/pom.xml` refused without asking).
- [ ] **Step 2–4:** Run (fail), implement, run (pass). Move `history.js` to `agents/shared/` if importing it across agents.
- [ ] **Step 5:** Commit `Add scaffolder verify and fix loop`.

### Task 7: Orchestrator, CLI and mock mode

**Files:** Create `src/run.js`, `src/cli.js`, `src/format.js`, `src/mock.js`; modify root `package.json` (add `agent:scaffold`).

**Produces:** `runScaffold({ai, project, ticket, plan?, planOnly, ask, check, log}) -> {status: 'passed'|'planned'|'rejected'|'failed', detail, changed, usage, rejectedAttempt?}`. Order: clean git → baseline `check()` → plan → approve (revise loops) → build → check → fix. Anything but `passed` after writing starts calls `workspace.restore()`. CLI: `<ticket>`, `--project`, `--provider`, `--plan-only`, `--plan <file>`, `--keep` (mock). Plans are saved as `logs/scaffolder/<stamp>-plan.json` holding `{ticket, plan}`. SIGINT restores, then exits 130.

- [ ] **Step 1:** Failing tests: `passingRunKeepsTheChanges`; `rejectedPlanWritesNothing`; `failedRunRestoresTheProject`; `brokenBaselineStopsBeforePlanning`; `planOnlyWritesNothing`; `noTerminalMeansNo`.
- [ ] **Step 2–4:** Run (fail), implement, run (pass). The mock model plans one new file `frontend/src/utils/slug.ts`, writes it with a type error first, then fixes it.
- [ ] **Step 5:** Run `npm run agent:scaffold -- "demo" --provider mock` on the real sample app. Expected: plan shown, `y`, one failure, fix, `PASSED`, and `git status` clean afterwards.
- [ ] **Step 6:** Commit `Add scaffolder CLI and mock mode`.

### Task 8: Live run, docs, pull request

**Files:** Create `agents/scaffolder/README.md` (usage, flow, rules, talking points, limits), `agents/scaffolder/examples/`; modify root `README.md`.

- [ ] **Step 1:** `npm run agent:scaffold -- --plan-only "<ticket from the spec>"` with Groq. Show the plan to the user and get their approval.
- [ ] **Step 2:** `npm run agent:scaffold -- --plan <saved file>`. Expected: `PASSED`. If it cannot pass, report why; fix the agent, not the generated feature by hand.
- [ ] **Step 3:** Check by hand in the browser: create a category, refuse a duplicate, assign it to a product through the API, see it in the UI. Confirm `V1` and `V2` are unchanged.
- [ ] **Step 4:** Review the diff and record gaps honestly in the README.
- [ ] **Step 5:** Save the run log to `examples/`, check it for personal paths and keys, commit the agent and the generated feature as separate commits.
- [ ] **Step 6:** Ask the user before pushing; then open the pull request into `main`.
