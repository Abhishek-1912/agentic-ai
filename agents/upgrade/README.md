# Agent #6: upgrade agent

A new major version of a framework breaks things, and some of them break no test. This agent upgrades the sample backend from Spring Boot 3.5 to 4.0.10, repairs what fails, and checks that the app still answers the same way. It never commits or pushes.

```bash
npm run agent:upgrade -- --report-only
```

| Option | Meaning |
|---|---|
| (none) | upgrade `sample-app/backend` |
| `--report-only` | list the changes it would make; no model, nothing changed |
| `--project <dir>` | project with `backend/` and `frontend/`; default `sample-app` |
| `--probes <file>` | requests to compare; default `<project>/upgrade-probes.json` |
| `--provider <name>` | `mock`, `groq` or `anthropic` |
| `--keep` | keep the changes made in mock mode |

Needs Maven, Java 17 and the frontend packages installed. `backend/` must have no uncommitted changes.

## How it works

```
1. CHECK     code: the tests pass before anything is touched
2. RECORD    code: start the old app, ask the probe requests, keep the answers
3. APPROVE   you
4. RULES     code: the known Spring Boot 4 changes
5. ASSESS    code: backend tests, then start the new app and compare its answers
6. REPAIR    model, only if 5 fails, max 10 turns; a pom.xml change needs its own approval
7. VERIFY    code: every backend and frontend check
8. APPROVE   you read the diff; "n" restores the files
```

| File | Role |
|---|---|
| `src/rules.js` | the known changes |
| `src/probes.js`, `src/app.js` | runs the app on this computer and compares answers |
| `src/workspace.js`, `src/notes.js` | what the model may change, and facts it is given |
| `src/repair.js` | the only step that uses a model |
| `src/run.js` | the pipeline, approvals and rollback |

## The rules, and why

| Change | Without it | Tests notice? |
|---|---|---|
| update the `AutoConfigureMockMvc` import, add `spring-boot-starter-webmvc-test` | tests do not compile | yes |
| `flyway-core` → `spring-boot-starter-flyway` | no tables are created | yes |
| add `spring-boot-h2console` | `/h2-console` answers 404 | **no** |
| `fail-on-null-for-primitives=false` | a review without a rating loses `message` and `fieldErrors`, which the React app shows | **no** |
| `spring-boot-starter-web` → `spring-boot-starter-webmvc` | works, but the old name is deprecated | no |

The [comparison log](examples/without-two-rules.log) shows the two silent changes being caught when their rules are left out.

Sources: the [Spring Boot 4.0 migration guide](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Migration-Guide) and the [Jackson 3 migration page](https://github.com/FasterXML/jackson/blob/main/jackson3/MIGRATING_TO_JACKSON_3.md). The H2 console change was found by trying the upgrade.

## When is the model used?

On the sample app as it is, the rules do the whole job: no model call, no tokens. To see the model work, use the practice case: a test that uses `@MockBean`, which Spring Boot 4 removed and no rule covers.

On a clean project:

```bash
git checkout -b practice/upgrade
```

```bash
git apply agents/upgrade/examples/mock-bean/practice.patch
```

```bash
git add sample-app
```

```bash
git commit -m "Practice: a test that uses MockBean"
```

```bash
npm run agent:upgrade -- --provider mock
```

Leave out `--provider mock` to use the model in your `.env`.

## Rules enforced in code

- The model changes only Java sources under `backend/src`, web and JSON settings in `application.properties` (not where static files are served from), and `<dependencies>` in `pom.xml`.
- A test can be changed only when it does not compile, and cannot lose tests or assertions or be skipped.
- A dependency change is shown to you before Maven runs it. Version numbers of Spring Boot and Java, SQL files and the probe file are never changed by the model.
- The app is started on `127.0.0.1` only, without your API keys, and is stopped afterwards.
- A failed, rejected or interrupted run restores every file.

## Limits

- One upgrade only: Spring Boot 3.5 to 4.0, on a project shaped like the sample app.
- The comparison sees only what the probes ask. It cannot prove two apps are the same. Dates and times are not compared; a change in how they are written is reported for you to judge.
- The rules come from one trial on one small app. A real project would need more rules.
- Running the checks and the app runs generated code. The filters are a safety net, not a sandbox.

## Design choices (interview talking points)

| Choice | Talking point |
|---|---|
| Rules before the model | "Known changes are plain code; the model only handles what is left." |
| Migration notes | "A model's knowledge stops at some date, so I supply the new facts myself." |
| Compare old and new | "All tests passed and the API had still changed." |
| No tokens when not needed | "If rules are enough, the agent does not call a model." |

## Results

Run on temporary copies of the sample app with real Maven, Java and frontend commands:

| Case | Result |
|---|---|
| the sample app | upgraded by the rules, 10 of 10 requests answered as before, no model call |
| the `@MockBean` practice case | upgraded after the **scripted** mock model rewrote the test, [log](examples/mock-bean/mock-run.log) |

Both runs report one change that is not counted as a difference: the date on Spring's default error page was written `…+00:00` before and is written `…Z` after. Review requests show it so you can decide.

A separate review found that the end of a failed app's log was cut off, that a test stayed editable after it compiled again, and that a web setting could publish the configuration file; all fixed, with tests. It also showed that a change in how dates are written was hidden, which is how the error-page change above was found.

Live run of the practice case with Groq (`openai/gpt-oss-120b`), one attempt, run by hand on a practice branch, [log](examples/mock-bean/groq-run.log):

| Failure left after the rules | Result | Model turns | Tokens in / out |
|---|---|---|---|
| `@MockBean` does not compile | upgraded; all checks passed, 10 of 10 requests answered as before | 2 | 3265 / 293 |

The model rewrote the import and the annotation to `@MockitoBean` and changed nothing else. This is an easy case and a single run: the answer was in the migration note the agent gave it, so it shows the pipeline working with a real model, not the model working out Spring Boot 4 by itself.

The upgraded sample app is not committed to this repository.
