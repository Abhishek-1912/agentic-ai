# Agent #3: bug fixer

Give it an error. It finds the cause, writes a test that fails because of the bug, asks you, fixes the code until that test and every other check passes, then shows you the diff and keeps it only if you approve.

```bash
npm run agent:fix -- --error bug.txt
```

| Option | Meaning |
|---|---|
| `--error <file>` | text file with a stack trace, failing test output or browser error |
| `--project <dir>` | project with `backend/` and `frontend/`; default `sample-app` |
| `--provider <name>` | `mock`, `groq` or `anthropic` |
| `--keep` | keep the changes made in mock mode |

The project must have no uncommitted changes. The agent never commits: review with `git diff`.

## Try it on a practice bug

`main` has no known version of these bugs; the patches in `examples/` put them in on purpose. Use a throwaway branch.

```bash
git checkout -b practice/java-bug
```

```bash
git apply agents/bug-fixer/examples/java-null-category/bug.patch
```

```bash
git commit -am "Practice bug"
```

```bash
npm run agent:fix -- --error agents/bug-fixer/examples/java-null-category/error.txt --provider mock
```

Leave out `--provider mock` to use the model in your `.env`. The React bug is in `examples/react-null-category`.

At **Fix this bug?** answer `y` or `n`. Any other text is taken as a comment: the agent diagnoses again and rewrites the test with your comment.

## How it works

```
error ─▶ 1. DIAGNOSE ─▶ 2. REPRODUCE ─▶ 3. APPROVE ─▶ 4. FIX ─▶ 5. APPROVE ─▶ report
          read-only       new test,        you          max 8 turns   you read the diff;
                          must fail                     else restore  "n" restores
```

| File | Role |
|---|---|
| `src/trace.js` | picks the exception and project lines out of the error, without a model |
| `src/diagnose.js` | reads only; submits cause, files and the new test's path |
| `src/reproduce.js` | writes one test (told how the project's classes are declared) and judges whether it really shows the bug |
| `src/fix.js` | changes the source until everything passes |
| `src/run.js` | the pipeline, approval and rollback |

## Rules enforced in code

- A test counts only if it compiles, runs, and its failure (not just its name or the log) shows the exception from the error.
- No source file is written before you answer `y`.
- A fix that passes every check is still undone unless you approve its diff.
- The new test is frozen after approval. Existing tests cannot be written at all.
- Only the diagnosed source files can change; another one needs your permission.
- No changes to migrations, `pom.xml`, `package.json` or config.
- Rejected, failed or interrupted runs restore the project.

## Limits

- The new test runs generated code **before** you approve. The content filters are a safety net, not a sandbox.
- A passing test shows this error is gone, not that the fix is the best one. Read the diff.
- One bug per run. It fixes existing files only.
- The exception name is compared, not the message. A different failure of the same type would pass, so read the test before approving.
- Under a token limit, very large files are shown as excerpts and may be too big to rewrite.
- A new test could declare a Spring `@Configuration` or `@ControllerAdvice` that affects other tests. Check for that when you approve.
- A bug caused by a wrong TypeScript type needs a cast in the test, because the test must type-check before the fix.

## Design choices (interview talking points)

| Choice | Talking point |
|---|---|
| Reproduce before fixing | "The agent has to prove the bug with a failing test before it may touch the source." |
| Frozen test | "It can't make the test pass by editing the test." |
| Check the reason for failure | "A compile error also fails a test, so I check it fails for the same reason as the report." |
| Parse the trace in code | "Finding file and line needs no AI, so I don't spend tokens on it." |
| A second approval on the diff | "Green checks don't prove a fix is right, so a human reads the diff before it is kept." |
| Approval after proof | "I ask the human to judge a proven bug, not a guess." |

## Results

Both practice bugs pass end to end with the scripted mock model, which only shows the pipeline works.

### Live runs with Groq (`openai/gpt-oss-120b`, free tier), Java practice bug

No live run has reached a finished fix yet.

| Run | What happened |
|---|---|
| 1 | Correct cause. The first test did not compile; the second reproduced the bug and reached the approval question. A line of code typed there was taken as a comment, and all 3 new attempts failed to compile. Project restored. 17.4k tokens in, 3.6k out. [Log](examples/java-null-category/groq-run-1.log) |
| 2 | Stopped at the first request: Groq's daily token limit was used up. |

What run 1 showed, now fixed with tests but **not yet re-run live**:

| Problem | Fix |
|---|---|
| The test writer guessed `getName()` on a record and missed an import, because it only saw the files being fixed | It now gets a list of the project's classes with their declarations (shared with agent #2) |
| A comment at the approval question reached only the diagnosis, and the accepted test was thrown away | The test writer now gets the comment and its earlier test, and the terminal says the answer was taken as a comment |
