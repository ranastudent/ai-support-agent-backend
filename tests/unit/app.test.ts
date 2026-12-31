import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { statusSchema } from '../../src/http/status.js';
import { createLogger } from '../../src/lib/logger.js';
import { buildApp } from '../build-app.js';

const ok = () => Promise.resolve();
const down = () => Promise.reject(new Error('connection refused'));

describe('GET /health', () => {
  it('answers without touching the database', async () => {
    const database = vi.fn(ok);
    const response = await request(buildApp({ checks: { database, redis: null } })).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(database).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/wake', () => {
  it('answers any website without touching the database', async () => {
    const database = vi.fn(ok);
    const app = buildApp({ checks: { database, redis: null } });
    const response = await request(app)
      .get('/api/v1/wake')
      .set('Origin', 'https://shop.example.com');
    expect(response.status).toBe(204);
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(database).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/status', () => {
  it('is ok when the database answers and Redis is not used', async () => {
    const response = await request(buildApp()).get('/api/v1/status');
    expect(response.status).toBe(200);
    expect(statusSchema.parse(response.body)).toEqual({
      status: 'ok',
      checks: { database: 'ok', redis: 'disabled' },
    });
  });

  it.each([
    ['the database', { database: down }, { database: 'down', redis: 'disabled' }],
    ['Redis', { redis: down }, { database: 'ok', redis: 'down' }],
  ])('returns 503 when %s is down, without the reason', async (_name, checks, expected) => {
    const response = await request(
      buildApp({ checks: { database: ok, redis: null, ...checks } }),
    ).get('/api/v1/status');
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: 'degraded', checks: expected });
  });
});

describe('request handling', () => {
  it('allows only the configured website to read answers', async () => {
    const app = buildApp();
    const allowed = await request(app)
      .get('/health')
      .set('Origin', 'https://dashboard.example.com');
    const other = await request(app).get('/health').set('Origin', 'https://evil.example.com');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://dashboard.example.com');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not log headers, query values or IP addresses', async () => {
    let logs = '';
    const app = buildApp({
      logger: createLogger({
        level: 'info',
        destination: { write: (line) => void (logs += line) },
      }),
    });
    await request(app).get('/api/v1/status?code=private-1').set('X-Custom', 'private-2');
    expect(logs).toContain('/api/v1/status');
    expect(logs).not.toMatch(/private-|127\.0\.0\.1/);
  });

  it('returns JSON for an unknown route', async () => {
    const response = await request(buildApp()).get('/nope');
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ error: { code: 'not_found' } });
  });

  it('returns 400 for broken JSON', async () => {
    const response = await request(buildApp())
      .post('/api/v1/status')
      .set('Content-Type', 'application/json')
      .send('{broken');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: { code: 'bad_request' } });
  });
});
