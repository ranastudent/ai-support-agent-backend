# AI Support Agent: Backend

API for a support agent that answers customers from a business's own documents and shows its sources.

**Status: phase 2 of 8.** Businesses can sign up and log in, and their data is kept apart. Document upload and AI answers are not built yet.

- Frontend: https://github.com/ranastudent/ai-support-agent-frontend
- Live API: https://ai-support-agent-api-21ay.onrender.com/health

## What works today

- A business signs up, logs in, stays logged in and logs out.
- Signup and login also work with a Google account, when `GOOGLE_CLIENT_ID` is set.
- One business cannot see or change another's data. The database enforces it, not only the code.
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
2. Copy `.env.example` to `.env` and follow the notes in it to fill in `DIRECT_URL`, `DATABASE_URL` and `JWT_SECRET`.
3. `npm run db:deploy` creates the tables and the limited database login the API uses.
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

## How accounts are protected

- **Tenant isolation:** every table has a row-level security policy. The API logs in to Postgres as `app_user`, which cannot bypass the policies, and names the tenant at the start of each transaction. Without a tenant, every table looks empty. A test fails if a new table has no policy.
- **Passwords:** hashed with scrypt and a random salt.
- **Login:** a 15-minute access token, plus a refresh token in a cookie that scripts cannot read. The refresh token changes on every use. Using an old one again ends the session.
- **Google:** the browser sends the ID token from Google's button, and the API checks its signature, audience, issuer, expiry and that Google verified the email. Accounts are matched by Google's account id, never by email. A password account is connected to Google only by its logged-in owner, and only when both emails are the same.
- **Guessing:** 10 login attempts per email, and 30 signup, login or Google attempts per visitor and 300 per connecting address, in 15 minutes. The counters are in memory, so a restart clears them.

Known limits: the email of a password account is verified only by connecting Google, so someone can sign up with an email that is not theirs. There is no password reset, a Google account cannot add a password later, and signup reveals whether an email already has an account. After logout, an access token that was already issued works until it expires.

## Changing the API

1. Change the code, then run `npm run openapi`.
2. Merge and deploy the backend first.
3. Copy `openapi.json` to the frontend repo and run `npm run api:types` there.

A change must not break the frontend version that is already live.

## Deployment

Render web service on the free plan, deployed from `main` after CI passes. Each deploy runs the migrations with `DIRECT_URL`, checks the limited login in `DATABASE_URL`, and then starts the API. It sleeps after 15 idle minutes, so the first request can take about a minute.
