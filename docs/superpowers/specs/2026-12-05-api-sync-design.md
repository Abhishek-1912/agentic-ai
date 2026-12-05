# Agent #4: API contract sync (design)

Date: 2026-12-05. Status: approved.

## Why

The frontend's types and URLs are copied from the backend by hand. When a Java DTO or URL changes, the type check and the frontend tests (fake data) can still pass while the real app is broken. This agent finds the mismatch before a pull request and repairs the frontend. It is a portfolio piece, so it has to be easy to explain.

## Input

The project as it is now, compared with an earlier git version of the backend.

```bash
npm run agent:sync                    # compare with the last commit
npm run agent:sync -- --base main     # the backend change is already committed
npm run agent:sync -- --report-only   # show what changed, change nothing
```

## Goals

- List what changed in the API, each marked **breaking**, **warning** or **safe**.
- Find the changes in plain code, with no model.
- After approval, update the TypeScript types by code, and use the model only to repair what then fails.
- Keep the result only after the user reads the diff.
- No tokens when nothing in the frontend breaks. Work with Groq's free tier and offline with a mock model.

## Not goals

- Changing anything outside `frontend/src`. The backend is only read.
- Java beyond what the sample app uses: records, and `@RestController` classes with the standard mapping annotations.
- Generating a whole client, or adding libraries.
- Commits or pull requests by the agent.

## It would be a failure if

- an error is silenced instead of fixed (`any`, `@ts-ignore`, `@ts-expect-error`, edited types),
- a test is removed, skipped or loses assertions,
- something the agent cannot understand is silently ignored,
- a failed or rejected run changes the user's uncommitted backend work or leaves the frontend half-changed.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Parse records and controllers in code** | no new libraries or tokens, quick; only understands the sample app's style | **chosen** |
| B. OpenAPI from a running app | handles more Java; changes `pom.xml`, starts the app twice | rejected |
| C. Model compares the files | least code; can miss or invent changes, costs many tokens | rejected |

## How it works

1. **Start.** `frontend/` must have no uncommitted changes. The backend may: that is the usual case.
2. **Compare (code).** Read every record and controller at `--base` and now. A record is a request if a controller takes it as `@RequestBody`, and a response if a controller returns it, directly or inside another response; other records are ignored. Report differences.
3. **Report and approve.** The frontend checks must already pass. Show the changes, severity, and what will be written. Ask about unknown nullability. `y` continues.
4. **Types (code).** Edit only the affected fields in `frontend/src/types.ts`; comments and other lines stay. Types are then frozen.
5. **Find.** Run the type check, and check each URL in `api/client.ts` against the current controllers.
6. **Fix (model, at most 10 turns).** It may edit only files with an error, `api/client.ts` when a URL or request changed, and, after asking, one more existing file.
7. **Verify.** Frontend tests, type check, build, and no `client.ts` URL without a matching controller mapping (path variables match any `${...}`; the query string is ignored).
8. **Review.** Show the diff. `y` keeps it; anything else restores the frontend.

## What counts as a change

| Change | Severity |
|---|---|
| response field removed, retyped, or can now be `null` | breaking |
| response field added | safe |
| request field added or made required (`@NotNull`, `@NotBlank`) | breaking |
| request field added without those annotations | warning (a missing primitive becomes 0 or false) |
| request field removed | warning |
| endpoint URL or HTTP method removed or changed | breaking |
| endpoint added | safe |
| validation limit changed (`@Size`, `@Min`, `@Max`) | warning, reported only |
| a type the agent cannot translate (enum, map, generic class) | warning, reported, not changed |

One field removed and one added with the same type in the same record is also shown as a **possible rename**, and the model is told.

## Types and names

- `String`, `UUID`, dates and `Instant` become `string`; Java numbers and `BigDecimal` become `number`; `boolean` stays; `List<X>` becomes `X[]`.
- A field that can be `null` is written `name: T | null`.
- Java records are matched to TypeScript interfaces by a small file, `sample-app/contract-map.json` (`"ProductResponse": "Product"`, `"ReviewRequest": "NewReview"`). A record without an entry is reported and its type is not written, not guessed. (`ProductRequest` and `CategoryRequest` have no TypeScript interface today.)
- Nullability: primitives are never `null`; `@NotNull` and `@NotBlank` mean not null; `@Nullable` means nullable. For a new or retyped field with none of these, the agent asks. Without a terminal it assumes nullable, so the compiler forces the frontend to handle it.
- Unchanged fields keep their current TypeScript. Existing differences between Java and `types.ts` are listed as notes and not changed.

## Rules enforced in code

- Writes only under `frontend/src`; never `types.ts` by the model; no new files.
- A write that adds `any`, `@ts-ignore` or `@ts-expect-error` is refused. The content filters of the other agents apply.
- Existing tests may be edited (fake data often needs a new field) but cannot lose tests or assertions or gain skips.
- Failed, rejected or interrupted runs restore every file the agent wrote, and nothing else.

## Limits

- A URL built in an unusual way in `client.ts` is reported as "could not check".
- A change in meaning with the same name and type (euros to cents) cannot be seen.
- `x!` can hide a new `null`; the diff review is the guard.

## Practice changes

`examples/rename-field` (`ProductResponse.stock` to `quantity`) and `examples/change-url` (`/api/categories` to `/api/product-categories`), each a patch for a throwaway branch.

## Code and tests

`agents/api-sync/`: Java reader, comparison, types writer, URL check, fix loop, pipeline, CLI, mock model. Shared AI layer, workspace, approval and review are reused. Tests are written first and need no key, network or Maven. Done means both practice changes pass with the mock model using real frontend commands, and one is tried live with Groq and recorded honestly.

## Left to the builder

File layout inside the folder, exact messages, and prompt wording.

## Interview talking points

- "The backend and frontend can each pass their own tests and still disagree."
- "What changed is calculated exactly, so no model is involved."
- "I update the types first and let the compiler list what broke."
- "The model can't silence the compiler: that is checked in code."
