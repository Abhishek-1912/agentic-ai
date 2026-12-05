# Agent #6: upgrade agent (design)

Date: 2026-12-05. Status: approved.

## Why

A new major version of a framework breaks things in ways a model may not know about, and some of them do not break any test. This agent upgrades `sample-app/backend` from Spring Boot 3.5.16 to 4.0.10, repairs what fails, and checks that the app still answers the same way.

## What a trial run found

The upgrade was tried by hand on a throwaway copy (Java 17, Maven 3.9).

| # | After changing only the version | How it showed up |
|---|---|---|
| 1 | `AutoConfigureMockMvc` moved to another module and package | tests do not compile |
| 2 | Flyway no longer runs without `spring-boot-starter-flyway` | 5 tests fail: `missing table [categories]` |
| 3 | The H2 console needs `spring-boot-h2console` | **all tests pass**, `/h2-console/` answers 404 |
| 4 | Jackson 3 rejects a missing `int` before validation runs | **all tests pass**, `POST /reviews` with `{}` loses `message` and `fieldErrors`, which the frontend shows |
| 5 | `spring-boot-starter-web` is deprecated in favour of `spring-boot-starter-webmvc` | nothing fails |

With the changes in "Rules" below, all 12 tests passed and the compared requests gave the same status codes and the same data (only the order of two keys differed).

Sources: 1, 2 and 5 are covered by the [Spring Boot 4.0 migration guide](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Migration-Guide) (it does not name the new package in 1). The default behind 4 is listed in the [Jackson 3 migration page](https://github.com/FasterXML/jackson/blob/main/jackson3/MIGRATING_TO_JACKSON_3.md). I found no mention of 3 in the parts of either page that were read; it rests on the trial.

## Use

```bash
npm run agent:upgrade                    # upgrade sample-app/backend to Spring Boot 4.0
npm run agent:upgrade -- --report-only   # list the changes it would make, change nothing
```

## Goals

- Change the version and apply the known changes in plain code.
- Use the model only for what still fails, with the matching migration notes.
- Compare the app's answers before and after, so a silent change is caught.
- Keep the result only after the user reads the diff.
- Work with Groq's free tier, and offline with a mock model.

## Not goals

- Other upgrades: only Spring Boot 3.5 to 4.0. Not 4.1 or later, Java, or frontend libraries.
- Moving application code to every new style. The aim is the same behaviour on the new version.
- Gradle, multi-module builds, or projects unlike the sample app.
- Commits or pull requests by the agent.

## It would be a failure if

- tests pass but the app behaves differently and nobody is told,
- a test is removed, skipped or loses assertions,
- the comparison is made to pass by changing what it asks or ignores,
- a failed or rejected run leaves the project half-upgraded.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Own migration rules in code, plus the model** | exact and cheap for known changes; every rule has to be written and checked; one version step only | **chosen** |
| B. OpenRewrite recipes, model for the rest | covers far more cases and is what teams use; most of the work is done by a tool that is not ours, with less to explain | rejected |
| C. Model alone changes the version and fixes errors | least code; the model may not know Spring Boot 4, and nothing would catch silent changes | rejected |

## How it works

1. **Start (code).** `sample-app/backend` has no uncommitted changes, is on Spring Boot 3.5, and its tests pass.
2. **Record (code).** Start the old app on a free port, send the probe requests, save the answers.
3. **Plan and approve.** Show which rules apply to this project. `y` continues.
4. **Apply the rules (code).**
5. **Test and repair (model, at most 10 turns, only if tests fail).** It gets the errors and the notes that match them.
6. **Compare (code).** Start the new app, send the same requests, compare status codes and JSON. Key order and timestamps are ignored, but a change in how a timestamp is written is reported to the user. A difference goes back to the model within the same turn limit; one that remains is a failed run.
7. **Verify (code).** All backend and frontend checks.
8. **Review.** Show the diff and the comparison result. `y` keeps it; anything else restores the files.

## Rules

| Applied when | Change |
|---|---|
| always | parent version to 4.0.10 |
| `spring-boot-starter-web` is used | rename to `spring-boot-starter-webmvc` |
| `flyway-core` is used | replace with `spring-boot-starter-flyway` |
| `spring.h2.console.enabled=true` | add `spring-boot-h2console` |
| a test imports `AutoConfigureMockMvc` | add `spring-boot-starter-webmvc-test`, change the import |
| a record under `src/main` has a primitive field | add `spring.jackson.deserialization.fail-on-null-for-primitives=false` (keeps the old behaviour) |

Changes the sample app does not need, such as `@MockBean` to `@MockitoBean`, are **notes** for the model, not code rules.

## Probe requests

`sample-app/upgrade-probes.json`: reads, a not-found, valid and invalid writes, a body that is not JSON, and the H2 console. Both apps use the in-memory database, so each starts from the same data.

## What the model may change

Java sources and tests under `backend/src`, `application.properties`, and `<dependencies>` in `pom.xml`, with the checks of agent #5: a dependency change needs its own approval, tests cannot be weakened, and nothing that silences the compiler. It cannot change the probe file, the Spring Boot version or the Java version.

## Practice case

The rules alone upgrade the sample app, so on it the model is not called and no tokens are used. To exercise the model, `agents/upgrade/examples/mock-bean/` is a patch adding a test that uses `@MockBean`, which Spring Boot 4 removed.

## Code and tests

`agents/upgrade/`: rules, notes, probe runner, comparison, fix loop, pipeline, CLI, mock model; the AI layer, workspace, approval, POM check and review of earlier agents are reused. Tests are written first and need no key, network or Maven. Done means: a real run upgrades the sample app with all checks and the comparison passing, the practice case passes with the mock model and real commands, and the practice case is tried live with Groq and recorded honestly. Whether the upgraded sample app is committed to `main` is the user's decision after that.

## Limits

- The comparison only sees what the probes ask. It cannot prove two apps are the same.
- The rules come from one trial on one small app; a real project would need more.
- Maven downloads the new libraries, and running the app runs generated code. The filters are a safety net, not a sandbox.

## Left to the builder

File layout inside the folder, exact messages, prompt and note wording.

## Interview talking points

- "A model's knowledge stops at some date, so I supply the migration facts myself."
- "Known changes are plain code; the model only handles what is left."
- "All tests passed and the API had still changed, so I compare the old and new app."
- "On this app the rules do the whole job, and the agent says so instead of spending tokens."
