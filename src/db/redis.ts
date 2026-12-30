import { Redis } from 'ioredis';
import type { Logger } from 'pino';

/** Redis is optional. Without REDIS_URL the app runs and reports it as "disabled". */
export function createRedis(url: string | undefined, logger: Logger): Redis | null {
  if (!url) return null;
  const redis = new Redis(url, { maxRetriesPerRequest: 1, connectTimeout: 5_000 });
  redis.on('error', (error) => logger.warn({ err: error }, 'Redis connection problem'));
  return redis;
}
