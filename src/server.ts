import 'dotenv/config';
import { loadEnv, type Env } from './config/env.js';
import { createDatabase } from './db/client.js';
import { createRedis } from './db/redis.js';
import { createApp } from './http/app.js';
import { createLogger } from './lib/logger.js';

function readEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}

const env = readEnvOrExit();
const logger = createLogger({ level: env.LOG_LEVEL, secrets: [env.DATABASE_URL, env.REDIS_URL] });
const database = createDatabase(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL, logger);

const app = createApp({
  logger,
  corsOrigins: env.CORS_ORIGINS,
  checks: {
    database: () => database.$queryRaw`SELECT 1`,
    redis: redis ? () => redis.ping() : null,
  },
});

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Could not start the server');
    process.exit(1);
  }
  logger.info({ port: env.PORT }, 'Server started');
});

let stopping = false;
function shutDown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Shutting down');

  // Exit anyway if a connection refuses to close.
  setTimeout(() => process.exit(1), 10_000).unref();

  server.close(() => {
    redis?.disconnect();
    void database.$disconnect().finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutDown('SIGTERM'));
process.on('SIGINT', () => shutDown('SIGINT'));
