# AI Support Agent: Backend

API for a support agent that answers customers from a business's own documents and shows its sources.

**Status: phase 1 of 8.** The foundation works. Accounts, document upload and AI answers are not built yet.

- Frontend: https://github.com/ranastudent/ai-support-agent-frontend
- Live API: https://ai-support-agent-api-21ay.onrender.com/health

## What works today

- Startup stops with a clear message when an environment variable is missing or wrong.
- `GET /health` says whether the server process is running.
- `GET /api/v1/status` says whether the database and Redis are reachable.
- Passwords, tokens and connection strings are removed from logs.
- CI checks every pull request against a real Postgres with pgvector and a real Redis.

## Stack

Node.js 24, TypeScript, Express, PostgreSQL with pgvector (Neon), Prisma, Redis (optional), Vitest.

## Run it locally

You need Node.js 24 and a free [Neon](https://neon.com) project. Docker is not needed.

1. `npm install`
2. Copy `.env.example` to `.env`. Fill in `DATABASE_URL` and `DIRECT_URL` from your Neon project.
3. `npm run db:deploy` creates the tables.
4. `npm run dev` starts the API at http://localhost:4000.

## Commands

| Command                    | What it does                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run lint`             | Code rules and formatting                                                                 |
| `npm run typecheck`        | TypeScript check                                                                          |
| `npm test`                 | Unit tests. No database needed.                                                           |
| `npm run test:integration` | Tests against `TEST_DATABASE_URL`. Refuses a database whose name does not end in `_test`. |
| `npm run build`            | Compiles to `dist/`                                                                       |
| `npm run openapi`          | Rewrites `openapi.json`, which the frontend copies                                        |

## Changing the API

1. Change the code, then run `npm run openapi`.
2. Merge and deploy the backend first.
3. Copy `openapi.json` to the frontend repo and run `npm run api:types` there.

A change must not break the frontend version that is already live.

## Deployment

Render web service on the free plan, deployed from `main` after CI passes. It sleeps after 15 idle minutes, so the first request can take about a minute.
