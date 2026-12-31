# AI Support Agent: Backend

[![CI](https://github.com/ranastudent/ai-support-agent-backend/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ranastudent/ai-support-agent-backend/actions/workflows/ci.yml)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![PostgreSQL with pgvector](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?logo=postgresql&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A multi-tenant REST API for small businesses. A business uploads its documents, and an AI agent answers its customers from them, on a website, in Telegram and in Messenger. Every answer shows the quote that proves it. When there is no proof, a person takes over.

**[Live site](https://ai-support-agent-web.onrender.com)** · **[Chat in the demo shop](https://ai-support-agent-web.onrender.com/shop.html)** · [API health](https://ai-support-agent-api-21ay.onrender.com/health) · [Android app (APK)](https://ai-support-agent-web.onrender.com/download/ai-support-agent.apk) · [Frontend repository](https://github.com/ranastudent/ai-support-agent-frontend)

![The agent answers a question about delivery in the demo shop and shows the line of the document behind it](docs/images/chat-light.jpg)

The dashboard is also a Progressive Web App (PWA): open the live site in Chrome and press "Install the app".

> The demo runs on a free server that sleeps when idle, so the first answer can take about a minute.

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [How well it answers](#how-well-it-answers)
- [Tech stack](#tech-stack)
- [Run it on your own computer](#run-it-on-your-own-computer)
- [Environment variables](#environment-variables)
- [Commands](#commands)
- [API overview](#api-overview)
- [Project structure](#project-structure)
- [Testing and CI](#testing-and-ci)
- [Deployment](#deployment)
- [Known limits](#known-limits)
- [Documentation](#documentation)
- [License](#license)
- [Author](#author)

## Features

**Answers with proof**

- Answers from PDF, TXT, Markdown and CSV files, with the document, page and quote behind each answer.
- Code checks that every quote really stands in the document, and refuses numbers, links and emails that are not proven.
- Hands over to a person when the documents have no answer. The owner can then teach the agent that answer.
- Shows the status of each document, and can retry or delete it.
- Understands English, Bengali and Banglish, as text or as speech, and questions about a picture.

**Customer service**

- Order check, after the customer proves with an email or phone number that the order is theirs.
- Orders in the chat with cash on delivery, and tickets for the team.
- The owner can answer in the same chat, and the agent is quiet meanwhile.
- The same agent in the website widget, a Telegram bot and a Facebook Page.

**For the business**

- Signup and login with a password or a Google account.
- A team with three roles: owner, manager and support staff, invited with a link that works once.
- Push notifications when a customer needs a person, ratings, a 30-day report and daily usage.
- Orders and products in and out as CSV files, with English or Bengali column names and a preview before anything is saved.
- Download or delete all data of the business. A customer can delete their own chat.

**Security**

- PostgreSQL row-level security keeps businesses apart, even if the application code has a mistake.
- 16 of 16 [prompt injection attacks](eval/reports/attacks.md) were stopped in a test on the live API.
- Rate limits, rotating refresh tokens, encrypted channel keys, and no secrets in the logs.

![The documents page of the dashboard](docs/images/documents.jpg)

## Architecture

```mermaid
flowchart LR
  W[Chat on a website] --> A
  T[Telegram] -- webhook --> Q[(Saved messages)]
  M[Messenger] -- webhook --> Q
  Q --> A
  O[Dashboard of the owner] --> API[Express API]
  API --> D[(Postgres with pgvector)]
  A[Agent] -- "1. closest passages of this business" --> D
  A -- "2. rules, passages, question" --> G[Gemini]
  G -- "3. calls one tool" --> C{Checks in code}
  C -- "quote is real, numbers are proven" --> R[Answer with source]
  C -- "refused" --> G
  C -- "no proof" --> H[A person takes over]
```

1. Documents are split into passages, turned into vectors with Gemini and stored in Postgres with pgvector.
2. A question loads the six closest passages of that business only.
3. The model can reply only by calling a tool: answer, hand over, open a ticket or check an order.
4. Code checks the reply. A refused answer goes back to the model, with three tries in total.

The details are in [How a question is answered](docs/answering.md) and [How documents are processed](docs/documents.md).

## How well it answers

50 questions in English, Bengali and Banglish about two invented businesses, asked on the live API on 2026-12-30:

|                                               | `gemini-3.5-flash-lite` (used first) | `gemini-3.1-flash-lite` (backup) |
| --------------------------------------------- | ------------------------------------ | -------------------------------- |
| Correct                                       | 48 of 50 (96%)                       | 45 of 50 (90%)                   |
| Handed over when the documents have no answer | 10 of 10                             | 7 of 10                          |
| Grounded, of the replies that state facts     | 32 of 34 (94%)                       | 33 of 36 (92%)                   |
| Median time                                   | 3.6 s                                | 3.0 s                            |
| Cost per 1,000 replies, if it were paid       | $1.47                                | $1.01                            |

Claude, the AI model that also helped to write this project, graded every reply next to the documents. No person has graded them. The set is small, and part of the rules was improved after the first runs (78%, then 90% correct). The target of 95% grounded replies was missed. The typical mistake: a product is sold only in one shop, and the agent still offers delivery. [The report](eval/reports/README.md) shows all replies, so you can judge them yourself.

## Tech stack

| Area       | Used here                                                                |
| ---------- | ------------------------------------------------------------------------ |
| Runtime    | Node.js 24, TypeScript, Express                                          |
| Database   | PostgreSQL with pgvector (Neon), Prisma                                  |
| Redis      | Optional, only connected and shown in the status. The live demo has none |
| AI         | Gemini for answers, embeddings, speech and pictures                      |
| Validation | Zod, with an OpenAPI contract that the frontend uses for its types       |
| Files      | unpdf and csv-parse                                                      |
| Tests      | Vitest, Supertest                                                        |
| Delivery   | GitHub Actions, Docker, Render                                           |

## Run it on your own computer

This guide takes you from nothing to a working copy on Windows, macOS or Linux. The project has two parts, and you need both: this backend (the API) and the [frontend](https://github.com/ranastudent/ai-support-agent-frontend) (the dashboard and the chat). Set up the backend first.

### What you need

| Tool                                                   | Why                                                                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| [Git](https://git-scm.com/downloads)                   | Downloads the code                                                                             |
| [Node.js 24](https://nodejs.org)                       | Runs the project. Check it with `node -v`, which must start with `v24`                         |
| A [Neon](https://neon.com) account                     | A free PostgreSQL database online. With Docker you can use a database on your computer instead |
| A [Gemini API key](https://aistudio.google.com/apikey) | Optional. Without it, a simple test mode answers                                               |

### 1. Get the code

Open a terminal (on Windows: PowerShell) in the folder where you keep your projects:

```sh
mkdir ai-support-agent
cd ai-support-agent
git clone https://github.com/ranastudent/ai-support-agent-backend.git
git clone https://github.com/ranastudent/ai-support-agent-frontend.git
cd ai-support-agent-backend
npm ci
```

`npm ci` installs exactly the package versions that the project was tested with.

### 2. Create the settings file

```sh
cp .env.example .env
```

Open `.env` in your editor. The next steps fill in the empty lines. This file holds secrets, so never commit it. Git ignores it already.

### 3. Prepare a database

Choose **one** of the two ways.

**A. Neon (online, no Docker)**

1. Create a project in the [Neon Console](https://console.neon.tech) and press **Connect**.
2. Turn **Connection pooling** off, copy the connection string, and paste it after `DIRECT_URL=`.
3. Turn **Connection pooling** on, copy the string again, and paste it after `DATABASE_URL=`. Its host contains `-pooler`.
4. In `DATABASE_URL` only, replace the user name with `app_user`, and the password with a long one that you make up from letters and numbers. You do not need to create this user: step 5 does it.

The two lines then look like this:

```sh
DIRECT_URL=postgresql://neondb_owner:PASSWORD_FROM_NEON@ep-example-123.region.aws.neon.tech/neondb?sslmode=require
DATABASE_URL=postgresql://app_user:YOUR_OWN_LONG_PASSWORD@ep-example-123-pooler.region.aws.neon.tech/neondb?sslmode=require
```

**B. Docker (on your computer)**

```sh
docker run --name support-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d pgvector/pgvector:pg18
```

```sh
DIRECT_URL=postgresql://postgres:postgres@localhost:5432/postgres
DATABASE_URL=postgresql://app_user:YOUR_OWN_LONG_PASSWORD@localhost:5432/postgres
```

The API uses the limited user `app_user`, because the database owner could go around the rules that keep businesses apart.

### 4. Fill in the other settings

- `JWT_SECRET`: run this command and paste the result.

  ```sh
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```

- **With a Gemini key:** paste it after `GEMINI_API_KEY=`.
- **Without a key:** set `AI_PROVIDER=fake`. Everything works, but this mode only looks for equal words, so its answers are poor.

The rest can stay as it is. All settings are explained in [Environment variables](#environment-variables).

### 5. Create the tables and start the API

```sh
npm run db:deploy
npm run dev
```

The first command must end with `Database role is ready.` Then open http://localhost:4000/api/v1/status. It should show `"status":"ok"` and `"database":"ok"`. Redis is `disabled`, which is fine.

### 6. Start the frontend

Leave the API running, and open a **second** terminal in the folder `ai-support-agent`:

```sh
cd ai-support-agent-frontend
npm ci
npm run dev
```

### 7. Try it

1. Open http://localhost:5173/signup and create an account. The email is not checked, so `owner@example.com` works.
2. Open **Documents**, upload a small TXT or PDF file, and wait until it says **Ready**.
3. Open **Chat widget**, press **Try it on a test page**, and ask the chat something from your file.

Press `Ctrl + C` in a terminal to stop that part. The next time, only `npm run dev` in both folders is needed.

### Get a newer version

Run this in both folders, and `npm run db:deploy` in the backend as well:

```sh
git pull
npm ci
```

### If something does not work

| What you see                                         | What to do                                                                        |
| ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| `Unsupported engine`, or odd errors while installing | Check `node -v`. The project needs Node.js 24                                     |
| PowerShell says that running scripts is disabled     | Use `npm.cmd` instead of `npm`, or use Command Prompt, where `copy` replaces `cp` |
| `Invalid environment variables`                      | The message names the line in `.env` that is missing or wrong                     |
| `DATABASE_URL must log in as "app_user"`             | Change the user name in `DATABASE_URL`, not in `DIRECT_URL`                       |
| `EADDRINUSE`                                         | Another program uses port 4000. Stop it, or an older copy of the API              |
| The website opens, but signup fails                  | Check that the API is still running in the other terminal                         |
| Uploads or answers are off                           | Set `GEMINI_API_KEY`, or `AI_PROVIDER=fake`, and start the API again              |

## Environment variables

| Variable             | Required   | Default                 | What it is for                                                                  |
| -------------------- | ---------- | ----------------------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`       | Yes        |                         | Pooled connection with the limited login `app_user`                             |
| `DIRECT_URL`         | Migrations |                         | Direct connection with the owner's login, used only to set up the database      |
| `JWT_SECRET`         | Yes        |                         | Signs login tokens, at least 32 characters                                      |
| `GEMINI_API_KEY`     | For AI     |                         | Without it, uploads and answers are off                                         |
| `AI_PROVIDER`        | No         | `gemini`                | `fake` works without a key, but its answers are poor. Not allowed in production |
| `ANSWER_MODELS`      | No         | Both Flash-Lite models  | Models that answer, in the order in which they are tried                        |
| `DAILY_ANSWER_LIMIT` | No         | `400`                   | Answers per day for all businesses together                                     |
| `GOOGLE_CLIENT_ID`   | No         |                         | Turns on login with Google                                                      |
| `PUBLIC_URL`         | No         | Set by Render           | The https address of the API, for Telegram and Messenger                        |
| `CORS_ORIGINS`       | No         | `http://localhost:5173` | Websites that may call the API from a browser, with commas between them         |
| `ALERT_EMAIL`        | No         |                         | The account whose devices get a notification when the server fails              |
| `CLIENT_IP_HEADER`   | No         |                         | A header with the visitor's address that the host always sets itself            |
| `REDIS_URL`          | No         |                         | Leave it empty to run without Redis                                             |
| `NODE_ENV`           | No         | `development`           | `development`, `test` or `production`                                           |
| `PORT`               | No         | `4000`                  | The port of the API                                                             |
| `LOG_LEVEL`          | No         | `info`                  | How much is written to the log                                                  |
| `TEST_DATABASE_URL`  | Tests only |                         | Database for the integration tests. Its name must end in `_test`                |

## Commands

| Command                    | What it does                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run lint`             | Code rules and formatting                                                                 |
| `npm run typecheck`        | TypeScript check                                                                          |
| `npm test`                 | Unit tests. No database needed.                                                           |
| `npm run test:integration` | Tests against `TEST_DATABASE_URL`. Refuses a database whose name does not end in `_test`. |
| `npm run build`            | Compiles to `dist/`                                                                       |
| `npm run openapi`          | Rewrites `openapi.json`, which the frontend copies                                        |

The evaluation, the attack tests and the demo shop have their own commands. See [How a question is answered](docs/answering.md#evaluation).

## API overview

All routes except `/health` start with `/api/v1`. The [API reference](docs/api.md) lists every route with the role it needs, and [`openapi.json`](openapi.json) is the full contract.

| Method and path                     | What it does                                   |
| ----------------------------------- | ---------------------------------------------- |
| `POST /auth/signup`, `/auth/login`  | Create a business, or log in                   |
| `POST /documents`                   | Upload a PDF, TXT, Markdown or CSV file        |
| `POST /chat`                        | Start a chat with the public key of a widget   |
| `POST /chat/messages`               | Ask a question and get the answer with sources |
| `GET /conversations`                | Conversations with customers, newest first     |
| `POST /conversations/{id}/messages` | Answer a customer as a person                  |
| `GET /tickets`                      | Requests of customers                          |
| `GET /orders`                       | The newest orders of the business              |
| `POST /teaching/answers`            | Teach the agent an answer                      |
| `POST /team/invitations`            | Make a link that lets one person join          |
| `GET /report`                       | How well the agent works, with ratings         |

## Project structure

```
.
├── src/
│   ├── ai/             Gemini and the fake provider for tests
│   ├── auth/           Signup, login, Google, tokens, roles
│   ├── chat/           The agent, its checks, search, voice, pictures
│   ├── channels/       Telegram and Messenger
│   ├── documents/      Upload, text extraction, passages, job runner
│   ├── orders/, shop/, csv/, tickets/
│   ├── teaching/, reports/, usage/, notifications/, alerts/
│   ├── business/, team/, widget/
│   ├── db/             Database clients and tenant isolation
│   ├── http/           Express app, errors, rate limits, status
│   ├── openapi/        Builds openapi.json
│   ├── config/, lib/   Environment variables and small helpers
│   └── server.ts       Starts the API
├── prisma/             Schema and migrations
├── tests/              Unit and integration tests
├── eval/               50 questions, attack tests and reports
├── docs/               Detailed documentation
└── .github/workflows/  CI and a check of the live app
```

Most feature folders hold `routes.ts` for HTTP, `service.ts` for the logic and `schemas.ts` for validation.

## Testing and CI

More than 400 automated tests: unit tests without a database, and integration tests against a real Postgres with pgvector and a real Redis. The integration tests also check that one business cannot read or change the data of another, and which role may use which route.

Every pull request must pass the lint rules, type check, OpenAPI check, all tests, a check that the schema matches the migrations, and the build. CI then builds the container and starts it against an empty database.

## Deployment

The API runs on Render's free plan and is deployed from `main` after CI passes. Each deploy runs the migrations first. CI also stores a container image as `ghcr.io/ranastudent/ai-support-agent-backend`.

Container commands, API changes, backups and monitoring are in [Operations](docs/operations.md).

## Known limits

- The live demo uses Google's free AI plan. **Do not upload private or personal information**, because Google may use the text to improve its products.
- Google's terms do not allow that plan for visitors in the EEA, Switzerland or the UK, so the live chat does not start there.
- The checks prove that a quote is real, not that the answer understands it correctly.
- Scanned PDFs are refused, and Bengali text in a PDF is often read wrongly. A TXT or CSV file keeps it correct.
- There is no password reset, and the email of a password account is verified only by connecting Google.
- The free database plan has no daily backup.

## Documentation

| Document                                                    | What is in it                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------------- |
| [How a question is answered](docs/answering.md)             | The agent, its checks, orders, tickets, limits, evaluation, attacks |
| [How documents are processed](docs/documents.md)            | Upload, passages, vectors, limits and measured memory               |
| [How accounts are protected](docs/security.md)              | Tenant isolation, roles, login, Google and known limits             |
| [Voice, Telegram and Messenger](docs/channels-and-voice.md) | Recordings, live words and webhooks                                 |
| [API reference](docs/api.md)                                | Every route with the role it needs                                  |
| [Operations](docs/operations.md)                            | API changes, container, deployment, backups and monitoring          |
| [Evaluation report](eval/reports/README.md)                 | All 50 questions and replies                                        |

## License

[MIT](LICENSE)

## Author

**Reduanul Islam**, junior backend / full-stack developer in Dhaka, Bangladesh

[GitHub](https://github.com/ranastudent) · [LinkedIn](https://www.linkedin.com/in/reduanul-islam-801363295/)
