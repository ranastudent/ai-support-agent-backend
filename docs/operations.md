# Operations

[Back to the README](../README.md)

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

## Monitoring

- `GET /health` says whether the server process is running. It does not touch the database, so the free database can sleep.
- `GET /api/v1/status` says whether the database and Redis are reachable.
- The developer gets a notification when the server fails (`ALERT_EMAIL`).
- A GitHub Actions workflow checks the live app every six hours, and opens an issue when it does not answer.
- Startup stops with a clear message when an environment variable is missing or wrong.
- Passwords, tokens and connection strings are removed from logs.
