import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthService, ROTATION_GRACE_MS } from '../../src/auth/service.js';
import { createDatabase } from '../../src/db/client.js';
import { buildApp, DASHBOARD } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const service = createAuthService(database);

const password = 'a long enough password';
let app: ReturnType<typeof buildApp>;
let email: string;

beforeEach(() => {
  app = buildApp({ service });
  email = `owner-${crypto.randomUUID()}@example.com`;
});

afterAll(async () => {
  await owner.tenant.deleteMany({
    where: { users: { some: { email: { startsWith: 'owner-' } } } },
  });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

type Reply = { headers: Record<string, unknown>; body: unknown };

const post = (path: string, cookie?: string) => {
  const call = request(app).post(`/api/v1/auth/${path}`).set('Origin', DASHBOARD);
  return cookie ? call.set('Cookie', cookie) : call;
};
const signUp = (businessName = 'Dhaka Tea House') =>
  post('signup').send({ businessName, email, password });
const setCookie = (reply: Reply) =>
  (reply.headers['set-cookie'] as string[] | undefined)?.[0] ?? '';
const cookieOf = (reply: Reply) => setCookie(reply).split(';')[0] ?? '';
const me = (reply: Reply) =>
  request(app)
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${(reply.body as { accessToken: string }).accessToken}`);

/** Makes every replaced token look older than the grace period. */
const passGracePeriod = () =>
  owner.refreshToken.updateMany({
    where: { user: { email }, rotatedAt: { not: null } },
    data: { rotatedAt: new Date(Date.now() - ROTATION_GRACE_MS - 1000) },
  });

describe('signup', () => {
  it('creates the business and its owner, and logs in', async () => {
    const reply = await signUp();
    expect(reply.status).toBe(201);
    const account = await me(reply);
    expect(account.body).toMatchObject({ user: { email }, business: { name: 'Dhaka Tea House' } });
  });

  it('keeps the refresh token away from scripts and other websites', async () => {
    const reply = await signUp();
    expect(setCookie(reply)).toMatch(/; Path=\/api\/v1\/auth;.*HttpOnly; Secure; SameSite=Strict/);
    expect(reply.text).not.toContain(cookieOf(reply).split('=')[1]);
    expect(reply.headers['cache-control']).toBe('no-store');
  });

  it('stores neither the password nor the refresh token', async () => {
    const reply = await signUp();
    const user = await owner.user.findUniqueOrThrow({
      where: { email },
      include: { refreshTokens: true },
    });
    const stored = JSON.stringify(user);
    expect(stored).not.toContain(password);
    expect(stored).not.toContain(cookieOf(reply).split('.')[1]);
  });

  it('accepts a business name in Bengali', async () => {
    const reply = await signUp('ঢাকা চা ঘর');
    expect((await me(reply)).body).toMatchObject({ business: { name: 'ঢাকা চা ঘর' } });
  });

  it('refuses a second account with the same email and leaves nothing behind', async () => {
    await signUp();
    const name = `Copy ${email}`;
    const reply = await post('signup').send({
      businessName: name,
      email: email.toUpperCase(),
      password,
    });
    expect(reply.status).toBe(409);
    expect(await owner.tenant.count({ where: { name } })).toBe(0);
  });
});

describe('login', () => {
  it('works with the right password, in any letter case of the email', async () => {
    await signUp();
    const reply = await post('login').send({ email: ` ${email.toUpperCase()} `, password });
    expect(reply.status).toBe(200);
    expect((await me(reply)).body).toMatchObject({ user: { email } });
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await signUp();
    const wrong = await post('login').send({ email, password: 'not the password' });
    const unknown = await post('login').send({ email: `x${email}`, password });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });
});

describe('refresh', () => {
  it('gives a new access token and replaces the refresh token', async () => {
    const first = await signUp();
    const second = await post('refresh', cookieOf(first));
    expect(second.status).toBe(200);
    expect(cookieOf(second)).not.toBe(cookieOf(first));
    expect((await me(second)).status).toBe(200);
  });

  it('lets two tabs refresh at the same moment', async () => {
    const cookie = cookieOf(await signUp());
    const replies = await Promise.all([post('refresh', cookie), post('refresh', cookie)]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
  });

  it('ends the whole session when an old token is used again', async () => {
    const first = await signUp();
    const second = await post('refresh', cookieOf(first));
    await passGracePeriod();
    expect((await post('refresh', cookieOf(first))).status).toBe(401);
    expect((await post('refresh', cookieOf(second))).status).toBe(401);
  });

  it('refuses an expired token, a made-up token and no token', async () => {
    const cookie = cookieOf(await signUp());
    await owner.refreshToken.updateMany({
      where: { user: { email } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const madeUp = `refresh_token=${crypto.randomUUID()}.${'a'.repeat(43)}`;
    for (const value of [cookie, madeUp, undefined])
      expect((await post('refresh', value)).status).toBe(401);
  });

  it('refuses a real token sent with the id of another tenant', async () => {
    const secretPart = cookieOf(await signUp()).split('.')[1];
    email = `owner-${crypto.randomUUID()}@example.com`;
    await signUp();
    const { tenantId } = await owner.user.findUniqueOrThrow({ where: { email } });
    const reply = await post('refresh', `refresh_token=${tenantId}.${secretPart}`);
    expect(reply.status).toBe(401);
  });
});

describe('logout', () => {
  it('ends this login and keeps the other one', async () => {
    const phone = await signUp();
    const laptop = await post('login').send({ email, password });
    const reply = await post('logout', cookieOf(phone));
    expect(reply.status).toBe(204);
    expect(setCookie(reply)).toMatch(/refresh_token=;.*Expires=Thu, 01 Jan 1970/);
    expect((await post('refresh', cookieOf(phone))).status).toBe(401);
    expect((await post('refresh', cookieOf(laptop))).status).toBe(200);
  });

  it('is fine without a login', async () => {
    expect((await post('logout')).status).toBe(204);
  });
});
