# AI Support Agent: Backend

API for a support agent that answers customers from a business's own documents and shows its sources.

**Status: complete.** Businesses sign up, upload documents and put a chat on their website. It answers customers from those documents, shows its sources, checks orders, and opens a ticket for the team when it is not sure.

- Frontend: https://github.com/ranastudent/ai-support-agent-frontend
- Try it: https://ai-support-agent-web.onrender.com/shop.html
- **Android app (APK):** https://ai-support-agent-web.onrender.com/download/ai-support-agent.apk
- The dashboard is also a Progressive Web App (PWA): open https://ai-support-agent-web.onrender.com in Chrome and press "Install the app".
- Live API: https://ai-support-agent-api-21ay.onrender.com/health

## How it fits together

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

16 of 16 [prompt injection attacks](eval/reports/attacks.md) were stopped.

## What works today

- A business signs up, logs in, stays logged in and logs out.
- Signup and login also work with a Google account, when `GOOGLE_CLIENT_ID` is set.
- A business uploads PDF, TXT, Markdown and CSV files, sees their status, and can retry or delete them.
- A customer asks in the chat widget and gets an answer with the document, page and quote behind it.
- A customer checks an order after proving with an email or phone number that it is theirs.
- A customer sends a request to the team, and the owner sees it as a ticket.
- The same agent answers in a Telegram bot and on a Facebook Page.
- Customers can speak, in Bengali or English: the words appear in the message box, or the recording is sent as a voice message.
- The owner answers a customer in the same chat, and the agent is quiet meanwhile.
- The owner gets a notification on the phone or computer when a customer needs a person.
- The owner answers what the agent did not know, and the agent tells the next customer.
- Customers rate a chat, and the owner reads a report of the last 30 days.
- Customers order products in the chat and pay in cash on delivery. The owner confirms, sends and tracks the order.
- Orders and products come in and go out as CSV files, with English or Bengali column names. The owner sees what would change before anything is saved.
- The owner invites a team with a link. A manager runs the shop, and support staff see only conversations, tickets and orders.
- Customers send a picture and ask about it.
- The owner downloads all data of the business, or deletes it for good. A customer deletes the own chat.
- The owner sees every conversation, which ones wait for a person, and how much was used today.
- One business cannot see or change another's data. The database enforces it, not only the code.
- Startup stops with a clear message when an environment variable is missing or wrong.
- `GET /health` says whether the server process is running.
- `GET /api/v1/status` says whether the database and Redis are reachable.
- Passwords, tokens and connection strings are removed from logs.
- The developer gets a notification when the server fails (`ALERT_EMAIL`), and GitHub opens an issue when the live app does not answer.
- CI checks every pull request against a real Postgres with pgvector and a real Redis.

## Stack

Node.js 24, TypeScript, Express, PostgreSQL with pgvector (Neon), Prisma, Redis (optional), Gemini (answers and embeddings), unpdf, Vitest.

## Run it locally

You need Node.js 24 and a free [Neon](https://neon.com) project. Docker is not needed.

1. `npm install`
2. Copy `.env.example` to `.env` and follow the notes in it to fill in `DIRECT_URL`, `DATABASE_URL` and `JWT_SECRET`.
3. `npm run db:deploy` creates the tables and the limited database login the API uses.
4. To upload documents and get answers, also set `GEMINI_API_KEY`, or set `AI_PROVIDER=fake` to try it without a key.
5. `npm run dev` starts the API at http://localhost:4000.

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
- **Roles:** every route names the lowest role that may use it, and a test checks all of them for each role. The role is in the access token. When the owner changes or removes a member, older tokens of that member stop working at once.
- **Invitations:** a link with a random token that works once, for 7 days. Only its hash is stored. The app sends no email, so the owner gives the link to the person.
- **Passwords:** hashed with scrypt and a random salt.
- **Login:** a 15-minute access token, plus a refresh token in a cookie that scripts cannot read. The refresh token changes on every use. Using an old one again ends the session.
- **Google:** the browser sends the ID token from Google's button, and the API checks its signature, audience, issuer, expiry and that Google verified the email. Accounts are matched by Google's account id, never by email. A password account is connected to Google only by its logged-in owner, and only when both emails are the same.
- **Guessing:** 10 login attempts per email, and 30 signup, login or Google attempts per visitor and 300 per connecting address, in 15 minutes. The counters are in memory, so a restart clears them.

Known limits: the email of a password account is verified only by connecting Google, so someone can sign up with an email that is not theirs. There is no password reset, a Google account cannot add a password later, and signup reveals whether an email already has an account. After logout, an access token that was already issued works until it expires.

## How documents are processed

1. The upload is checked and its text is read at once, so a file that cannot be used is refused with a reason. The original file is not kept.
2. The text is split into passages of about 450 tokens. A passage never spans two pages, and a CSV row stays in one piece. The token count is an estimate.
3. A job runner inside the API sends the passages to Gemini (`gemini-embedding-2`, 768 dimensions) and stores the vectors. Its state is in Postgres, so work that a restart interrupts continues without sending a passage twice. When Gemini is busy, the runner waits longer after each try, at most an hour, and gives up after about 25 hours. The daily limit of Gemini resets in that time.

The runner does not poll. It looks for work at startup and after an upload, because constant queries would keep the free database awake.

Limits: 10 MB and 100 pages per file, 300 passages per document, 20 documents per business, 10 uploads per hour per business and 3 at the same moment for everyone.

A PDF is read in a separate thread with a time limit and a memory limit, so a bad file cannot block or crash the API. Measured on Windows with the built server: a PDF of 9.9 MB with 100 pages raised its peak memory from 122 MB to 150 MB, three uploads at once to 179 MB, and a PDF made to use up memory was stopped at 409 MB. The free server has 512 MB.

**Do not upload private or personal information.** Google may use text sent to its free plan to improve its products.

Known limits: scanned PDFs are refused because there is no text recognition, and tables in a PDF become plain lines. Bengali text in a PDF is often read wrongly, because a PDF stores the letters in the order they are drawn. A TXT or CSV file keeps it correct. All documents share about 75 passages per minute, so one full document takes about 4 minutes and others wait for it.

## How a question is answered

1. Emails and phone numbers in the message are hidden before anything goes to Gemini. Names and addresses are not recognised.
2. The question becomes a vector, and the six closest passages of that business are loaded. A follow-up question is also searched together with the question before it.
3. `gemini-3.5-flash-lite` gets fixed rules, the last eight messages, the passages and the new message. It can only reply by calling a tool: `submit_answer`, `hand_over`, `open_ticket` or `check_order_status`. When this model is busy or used up, `gemini-3.1-flash-lite` starts again from the beginning.
4. An answer with facts needs at least one quote. The backend checks that every quote really stands in the passage it names. It also refuses a link or an email that stands in none of the passages, and a number of three or more digits that is neither in them nor calculated from the quoted prices. A percentage must be in the quotes. A reply that only says "we do not have this" becomes a handover. A refused answer goes back to the model, which has three tries in total.
5. A person takes over when the documents do not contain the answer, the customer asks for one, no valid quote was given, Gemini does not answer, or the daily limit is reached. The text of a handover is written by hand, not by the model.

This proves that a quote is real. It does not prove that the answer understands the quote correctly.

Documents and messages reach the model as data, and the rules tell it to ignore instructions inside them. That lowers the risk of prompt injection but cannot remove it. The model has no access to other businesses, because the search runs with the tenant of the chat token.

**Orders:** `check_order_status` never looks for an order by itself. It shows the customer a form for the order number and a contact, and backend code compares them. The model does not see the contact. A wrong number and a wrong contact get the same answer, and one order can be tried 10 times per hour. Only after that proof, and only in that conversation, does the tool return the order to the model. The orders are demo data.

**Tickets:** `open_ticket` only shows a form with a text the customer can change. Nothing is sent before the customer adds a contact and presses the button. The contact is saved in the ticket, not in the conversation.

**Daily limits:** each business has 100 answers a day and all businesses together have `DAILY_ANSWER_LIMIT`. After that no model is asked, and the customer can leave a ticket. A database function counts the answers, and the API's login cannot change that number in another way.

**Attacks:** `npm run eval:attacks -- http://localhost:4000` signs up a test business on a running API and tries 16 ways to trick the agent. The replies of the last run are in [`eval/reports/attacks.md`](eval/reports/attacks.md).

**Evaluation:** `npm run eval -- http://localhost:4000 first` asks 50 questions about two invented businesses on a running API and saves the replies in `eval/reports/first.json`. A reader then fills in `review` for each reply, and `npm run eval:report` writes the summary. `ANSWER_MODELS` chooses the models, so two of them can be compared.

**Demo shop:** `npm run demo -- https://ai-support-agent-api-21ay.onrender.com https://ai-support-agent-web.onrender.com` creates the business behind the demo shop on the website, with the documents of the evaluation and the demo orders, and prints its public key.

**The widget:** a website shows it with a public key. The owner can limit it to certain websites. Browsers respect that, but a program can lie about its website, so there are also limits: 20 messages per visitor in 10 minutes.

**Voice:** a recording is WebM, MP4, Ogg or WAV and at most 1 MB. The type is read from its first bytes.

1. `gemini-transcribe-1` writes down what was said. The customer chooses Bengali or English. When it fails, its free limit is used up, or it writes Bengali in Latin letters, `gemini-3.5-flash-lite` does it.
2. `POST /chat/transcript` returns the text for the message box and saves nothing.
3. `POST /chat/voice-messages` saves the recording with its text. The agent answers the text, so every check above applies.
4. Only the customer of that chat and the business can play a recording. It is deleted after 30 days; the text stays.

**Live words:** `POST /chat/live-voice` gives the browser a key for one session with `gemini-transcribe-live-1`. The browser sends its sound straight to Google, and the words appear while the customer speaks. The key is locked to this model, must be used within a minute and ends after two. The secret API key never leaves the server. When this fails, the recording is turned into text as above.

**Telegram and Messenger:** the owner enters the token of a bot, or the access token of a Facebook Page with the secret of the Meta app. The keys are encrypted with AES-256-GCM before they are saved, and no response contains them.

1. A webhook is accepted only with the secret that Telegram repeats, or with Meta's signature of the body.
2. The message is saved once per event id and confirmed at once, because an answer takes longer than the channels wait.
3. A runner in the API answers up to three customers at the same time, and the messages of one customer in order. A message that a stopped server left behind is found again.
4. The agent, its limits and its checks are the same as on the website. The quotes stand below the answer as text. Instead of a form, the customer types the email or phone number. Backend code reads it, so it is neither saved in the conversation nor sent to Gemini.

A Telegram bot answers only people who opened it with the owner's invitation link, because Telegram does not tell in which country someone is. A Meta app that is not published answers only people with a role in it. `PUBLIC_URL` is the address for the webhooks. Changing `JWT_SECRET` makes the saved keys unreadable, so the channels must be connected again.

**Region:** Google's terms do not allow its free AI plan for visitors in the EEA, Switzerland or the UK. The chat does not start when the browser reports a time zone from there, which is only an estimate.

## Changing the API

1. Change the code, then run `npm run openapi`.
2. Merge and deploy the backend first.
3. Copy `openapi.json` to the frontend repo and run `npm run api:types` there.

A change must not break the frontend version that is already live.

## Run it as a container

CI builds an image from the `Dockerfile`, starts it against an empty Postgres, and stores it as `ghcr.io/ranastudent/ai-support-agent-backend` when `main` changes. The live API does not use it: Render builds from the code.

```
docker run --rm --env-file .env ghcr.io/ranastudent/ai-support-agent-backend npm run setup:prod
docker run --env-file .env -p 4000:4000 ghcr.io/ranastudent/ai-support-agent-backend
```

The first command creates the tables and the limited database login. Values in `.env` must have no quotes, because Docker would keep them. With `NODE_ENV=production` in the image, the login cookie needs HTTPS.

## Deployment

Render web service on the free plan, deployed from `main` after CI passes. Each deploy runs the migrations with `DIRECT_URL`, checks the limited login in `DATABASE_URL`, and then starts the API. It sleeps after 15 idle minutes, so the first request can take about a minute.

## Backups

Neon can restore the live database to any moment of the last 6 hours (free plan). One snapshot is taken by hand before a risky migration. Beyond that, each business can download its own data from the dashboard as JSON. There is no daily backup, because the free plan has none and this repository is public.
