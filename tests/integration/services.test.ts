import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../../src/db/client.js';
import { createRedis } from '../../src/db/redis.js';
import { createApp } from '../../src/http/app.js';
import { createLogger } from '../../src/lib/logger.js';
import { getTestDatabaseUrl } from './test-database.js';

const logger = createLogger({ level: 'silent' });
const database = createDatabase(getTestDatabaseUrl());
const redis = createRedis(process.env.REDIS_URL, logger);

afterAll(async () => {
  redis?.disconnect();
  await database.$disconnect();
});

describe('real services', () => {
  it('reports the database and Redis as reachable', async () => {
    const app = createApp({
      logger,
      corsOrigins: [],
      checks: {
        database: () => database.$queryRaw`SELECT 1`,
        redis: redis ? () => redis.ping() : null,
      },
    });
    const response = await request(app).get('/api/v1/status');
    expect(response.body).toEqual({
      status: 'ok',
      checks: { database: 'ok', redis: redis ? 'ok' : 'disabled' },
    });
  });

  it('reports an unreachable database as down', async () => {
    const broken = createDatabase('postgresql://nobody:nothing@127.0.0.1:1/none_test');
    const app = createApp({
      logger,
      corsOrigins: [],
      checks: { database: () => broken.$queryRaw`SELECT 1`, redis: null },
    });
    const response = await request(app).get('/api/v1/status');
    expect(response.status).toBe(503);
    await broken.$disconnect();
  });

  it('has the vector extension', async () => {
    const rows = await database.$queryRaw<{ distance: number }[]>`
      SELECT '[1,0]'::vector <=> '[0,1]'::vector AS distance`;
    expect(rows).toEqual([{ distance: 1 }]);
  });

  it('does not allow two tenants with the same slug', async () => {
    const slug = `test-${crypto.randomUUID()}`;
    const tenant = await database.tenant.create({ data: { name: 'Test shop', slug } });
    try {
      await expect(database.tenant.create({ data: { name: 'Copy', slug } })).rejects.toMatchObject({
        code: 'P2002',
      });
    } finally {
      await database.tenant.delete({ where: { id: tenant.id } });
    }
  });
});
