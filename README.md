# agentic-ai

AI agents that take daily chores off a Java + React developer, built one at a time and tried on a small sample app.

| # | Agent | What it does | Status |
|---|---|---|---|
| 1 | [Test writer](agents/test-writer/README.md) | Writes JUnit / Vitest tests, runs them, fixes them until green | ✅ |
| 2 | [Feature scaffolder](agents/scaffolder/README.md) | Ticket → Spring layers + Flyway migration + React page, following project patterns | ✅ |
| 3 | [Bug fixer](agents/bug-fixer/README.md) | Stack trace → cause, failing test, fix | ✅ |
| 4 | [API contract sync](agents/api-sync/README.md) | Backend DTO changes → TypeScript types and calls, flags breaking changes | ✅ |
| 5 | [Build/CI fixer](agents/ci-fixer/README.md) | Reads a failing build and repairs it | ✅ |
| 6 | [Upgrade agent](agents/upgrade/README.md) | Spring Boot 3.5 → 4.0, checked against the old app's answers | ✅ |

Related: [pr-review-agent](https://github.com/Abhishek-1912/pr-review-agent), a GitHub Action that reviews pull requests.

## Layout

```
sample-app/backend    Spring Boot 3, Java 17, H2, Flyway: products, reviews and categories API
sample-app/frontend   React, TypeScript, Vite, Vitest + React Testing Library
agents/shared         provider-independent AI layer (mock | groq | anthropic) with tool calling
agents/<name>         one folder per agent, each with its own README and tests
```

## Setup

Needs Java 17, Maven, and Node 22 or newer.

```bash
cp .env.example .env
```

Put your own key in `.env` (free Groq keys: https://console.groq.com/keys). `.env` is git-ignored. Or set `AI_PROVIDER=mock` to try everything without a key.

```bash
(cd sample-app/backend && mvn test)
```

```bash
(cd sample-app/frontend && npm install && npm test)
```

```bash
npm test
```

(The last one, at the repo root, tests the agents themselves.)

## Run the sample app

```bash
mvn -f sample-app/backend/pom.xml spring-boot:run
```

```bash
npm --prefix sample-app/frontend run dev
```

Backend on http://localhost:8080, frontend on http://localhost:5173 (it forwards `/api` to the backend; set `API_URL` to change that).

## Branches

`main` is always working. Each agent is built on its own branch (`agent/01-test-writer`, `agent/02-scaffolder`, …) and merged through a pull request.

The sample app is deliberately under-tested: that is the work the test writer is there to do.
