import request from 'supertest';
import { SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';
import type { AuthService } from '../../src/auth/service.js';
import { createAccessTokens, createRefreshToken, readRefreshToken } from '../../src/auth/tokens.js';
import { createRateLimiter } from '../../src/http/rate-limit.js';
import { createLogger } from '../../src/lib/logger.js';
import { accessTokens, buildApp } from '../build-app.js';

const identity = {
  userId: crypto.randomUUID(),
  tenantId: crypto.randomUUID(),
  role: 'owner' as const,
};

afterEach(() => vi.useRealTimers());

describe('passwords', () => {
  it('accepts only the right password and never stores it', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).not.toContain('correct');
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('correct horse batterz', hash)).toBe(false);
  });

  it('gives the same password a different hash each time', async () => {
    expect(await hashPassword('same password')).not.toBe(await hashPassword('same password'));
  });
});

describe('access tokens', () => {
  const secret = 'the-real-secret-of-this-test-suite';
  const tokens = createAccessTokens(secret);

  it('returns who logged in', async () => {
    expect(await tokens.verify(await tokens.sign(identity))).toEqual(identity);
  });

  it('refuses a token signed with another secret, a changed one and an unsigned one', async () => {
    const forged = await createAccessTokens('another-secret-of-this-test-suite').sign(identity);
    const [header, , signature] = (await tokens.sign(identity)).split('.');
    const otherTenant = Buffer.from(JSON.stringify({ tenant: 'x' })).toString('base64url');
    const none = Buffer.from('{"alg":"none"}').toString('base64url');
    for (const token of [
      forged,
      `${header}.${otherTenant}.${signature}`,
      `${none}.${otherTenant}.`,
    ])
      expect(await tokens.verify(token)).toBeNull();
  });

  it('refuses an expired token and one made for something else', async () => {
    vi.useFakeTimers();
    const token = await tokens.sign(identity);
    vi.advanceTimersByTime(16 * 60 * 1000);
    expect(await tokens.verify(token)).toBeNull();
    vi.useRealTimers();

    const other = await new SignJWT({ tenant: identity.tenantId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(identity.userId)
      .setIssuer('ai-support-agent')
      .setAudience('widget')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(secret));
    expect(await tokens.verify(other)).toBeNull();
  });
});

describe('refresh tokens', () => {
  it('reads its own format and nothing else', () => {
    const token = createRefreshToken(identity.tenantId);
    expect(readRefreshToken(token)?.tenantId).toBe(identity.tenantId);
    for (const bad of ['', 'abc', `${token}x`, `not-a-tenant.${token.split('.')[1]}`])
      expect(readRefreshToken(bad)).toBeNull();
  });
});

describe('createRateLimiter', () => {
  it('blocks after the limit, per key, until the window ends', () => {
    vi.useFakeTimers();
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 });
    expect([limiter.hit('a'), limiter.hit('a'), limiter.hit('a')]).toEqual([null, null, 60]);
    expect(limiter.hit('b')).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(limiter.hit('a')).toBeNull();
  });
});

describe('account routes', () => {
  const wrongLogin = { logIn: () => Promise.resolve(null) } as unknown as AuthService;

  it('names each wrong field without repeating its value', async () => {
    const response = await request(buildApp())
      .post('/api/v1/auth/signup')
      .send({ businessName: '  ', email: 'not-an-email', password: 'short-pw' });
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      error: {
        code: 'invalid_input',
        fields: {
          businessName: 'Enter the name of your business.',
          email: 'Enter a valid email address.',
          password: 'Use at least 10 characters.',
        },
      },
    });
    expect(response.text).not.toMatch(/not-an-email|short-pw/);
  });

  it('answers a request without a body', async () => {
    const response = await request(buildApp()).post('/api/v1/auth/login');
    expect(response.status).toBe(400);
  });

  it('refuses the login cookie from another website', async () => {
    const response = await request(buildApp())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example.com');
    expect(response.status).toBe(403);
  });

  it('stops password guessing for one email, however it is written', async () => {
    const app = buildApp({ service: wrongLogin });
    const guess = (email: string) =>
      request(app).post('/api/v1/auth/login').send({ email, password: 'guess-guess' });
    for (let i = 0; i < 10; i++) expect((await guess('owner@shop.com')).status).toBe(401);
    const blocked = await guess(' Owner@Shop.com ');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await guess('someone@else.com')).status).toBe(401);
  });

  it('limits one address across many emails, using the header set by the host', async () => {
    const app = buildApp({
      auth: { service: wrongLogin, accessTokens, secureCookies: true, clientIpHeader: 'x-host-ip' },
    });
    const from = (address: string, forwardedFor: string) =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Host-Ip', address)
        .set('X-Forwarded-For', forwardedFor)
        .send({ email: `${crypto.randomUUID()}@shop.com`, password: 'guess-guess' });
    for (let i = 0; i < 30; i++) expect((await from('192.0.2.1', `10.0.0.${i}`)).status).toBe(401);
    expect((await from('192.0.2.1', '10.0.0.99')).status).toBe(429);
    expect((await from('192.0.2.2', '10.0.0.99')).status).toBe(401);
  });

  describe('when the site can forward requests', () => {
    // The chain that the live API receives through the site. Only the connecting address and
    // the visitor differ between requests.
    const throughSite = (visitor: string, connection: string) =>
      `${visitor}, 198.51.100.1, 198.51.100.1, ${connection}, 198.51.100.2, 10.0.0.1`;

    function setUp() {
      const app = buildApp({
        auth: {
          service: wrongLogin,
          accessTokens,
          secureCookies: true,
          clientIpHeader: 'x-host-ip',
        },
      });
      return async (connection: string, forwardedFor: string) => {
        const response = await request(app)
          .post('/api/v1/auth/login')
          .set('X-Host-Ip', connection)
          .set('X-Forwarded-For', forwardedFor)
          .send({ email: `${crypto.randomUUID()}@shop.com`, password: 'guess-guess' });
        return response.status;
      };
    }

    it('limits one visitor of the site whose connecting address keeps changing', async () => {
      const attempt = setUp();
      const visit = (visitor: string, i: number) =>
        attempt(`203.0.113.${i}`, throughSite(visitor, `203.0.113.${i}`));
      for (let i = 1; i <= 30; i++) expect(await visit('192.0.2.1', i)).toBe(401);
      expect(await visit('192.0.2.1', 31)).toBe(429);
      expect(await visit('192.0.2.2', 32)).toBe(401);
    });

    it('limits a direct caller who forges a new visitor every time', async () => {
      const attempt = setUp();
      // The host adds the real address, the edge and an internal hop after the forged part.
      const forge = (i: number) =>
        attempt(
          '192.0.2.1',
          `10.1.${Math.floor(i / 250)}.${i % 250}, 198.51.100.1, 198.51.100.1, 192.0.2.1, 198.51.100.2, 10.0.0.1`,
        );
      for (let i = 1; i <= 300; i++) expect(await forge(i)).toBe(401);
      expect(await forge(301)).toBe(429);
    });
  });

  it('logs a failed login without the email or the address', async () => {
    let logs = '';
    const logger = createLogger({
      level: 'info',
      destination: { write: (line) => void (logs += line) },
    });
    await request(buildApp({ logger, service: wrongLogin }))
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '192.0.2.7')
      .send({ email: 'owner@shop.com', password: 'guess-guess' });
    expect(logs).toContain('Login failed');
    expect(logs).not.toMatch(/owner@|192\.0\.2|guess/);
  });

  it.each([undefined, 'Bearer', 'Bearer nonsense', 'Basic abc'])(
    'refuses /me with authorization "%s"',
    async (authorization) => {
      const call = request(buildApp()).get('/api/v1/me');
      const response = await (authorization ? call.set('Authorization', authorization) : call);
      expect(response.status).toBe(401);
    },
  );
});
