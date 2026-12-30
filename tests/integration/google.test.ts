import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthService } from '../../src/auth/service.js';
import { createDatabase } from '../../src/db/client.js';
import { accessTokens, buildApp, DASHBOARD } from '../build-app.js';
import { createFakeGoogle } from '../fake-google.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const service = createAuthService(database);
const google = await createFakeGoogle();

const password = 'a long enough password';
let app: ReturnType<typeof buildApp>;
let email: string;
let sub: string;

beforeEach(() => {
  app = buildApp({
    auth: { service, accessTokens, verifyGoogle: google.verifyGoogle, secureCookies: true },
  });
  email = `google-${crypto.randomUUID()}@example.com`;
  sub = crypto.randomUUID();
});

afterAll(async () => {
  await owner.tenant.deleteMany({
    where: { users: { some: { email: { startsWith: 'google-' } } } },
  });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

type Reply = { body: unknown };
const tokenOf = (reply: Reply) => (reply.body as { accessToken: string }).accessToken;

const post = (path: string, body: object, accessToken?: string) => {
  const call = request(app).post(`/api/v1/auth/${path}`).set('Origin', DASHBOARD).send(body);
  return accessToken ? call.set('Authorization', `Bearer ${accessToken}`) : call;
};
const withGoogle = async (businessName?: string, claims = { sub, email }) =>
  post('google', { credential: await google.sign(claims), businessName });
const link = async (reply: Reply, claims = { sub, email }) =>
  post('google/link', { credential: await google.sign(claims) }, tokenOf(reply));
const signUp = (address = email) =>
  post('signup', { businessName: 'Password shop', email: address, password });
const me = async (reply: Reply) => {
  const response = await request(app)
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${tokenOf(reply)}`);
  return response.body as unknown;
};
const code = (reply: Reply) => (reply.body as { error?: { code: string } }).error?.code;

describe('login with Google', () => {
  it('asks a new visitor for the business name, then creates the account', async () => {
    const first = await withGoogle();
    expect([first.status, code(first)]).toEqual([404, 'google_account_new']);
    expect(await owner.user.count({ where: { email } })).toBe(0);

    const second = await withGoogle('Google shop');
    expect(second.status).toBe(201);
    expect(await me(second)).toMatchObject({
      user: { email, emailVerified: true, hasGoogle: true, hasPassword: false },
      business: { name: 'Google shop' },
    });
  });

  it('recognizes a returning visitor, also after the email at Google changed', async () => {
    const account = await me(await withGoogle('Google shop'));
    const again = await withGoogle(undefined, { sub, email: `new-${email}` });
    expect(again.status).toBe(200);
    expect(await me(again)).toEqual(account);
  });

  it('never connects to a password account by itself', async () => {
    await signUp();
    for (const businessName of [undefined, 'Google shop']) {
      const reply = await withGoogle(businessName);
      expect([reply.status, code(reply)]).toEqual([409, 'email_has_password']);
    }
    const user = await owner.user.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({ googleId: null, emailVerified: false });
  });

  it('creates one account when the visitor clicks twice', async () => {
    const replies = await Promise.all([withGoogle('Shop'), withGoogle('Shop')]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 201]);
    expect(await me(replies[0])).toEqual(await me(replies[1]));
  });

  it('treats a password for a Google account like any wrong password', async () => {
    await withGoogle('Google shop');
    const reply = await post('login', { email, password });
    const unknown = await post('login', { email: `x${email}`, password });
    expect([reply.status, reply.body]).toEqual([401, unknown.body]);
    expect((await signUp()).status).toBe(409);
  });
});

describe('connecting Google', () => {
  it('lets a password account use both ways to log in', async () => {
    const account = await signUp();
    expect(await me(account)).toMatchObject({
      user: { emailVerified: false, hasGoogle: false, hasPassword: true },
    });
    expect((await link(account)).status).toBe(204);
    expect((await link(account)).status).toBe(204);

    const byGoogle = await withGoogle();
    expect(byGoogle.status).toBe(200);
    expect(await me(byGoogle)).toMatchObject({
      user: { email, emailVerified: true, hasGoogle: true, hasPassword: true },
    });
    expect((await post('login', { email, password })).status).toBe(200);
  });

  it('refuses a Google account with another email', async () => {
    const account = await signUp();
    const reply = await link(account, { sub, email: `other-${email}` });
    expect([reply.status, code(reply)]).toEqual([409, 'google_email_differs']);
    expect(await me(account)).toMatchObject({ user: { hasGoogle: false, emailVerified: false } });
  });

  it('refuses a Google account that another account uses', async () => {
    await withGoogle('Google shop');
    const other = `google-${crypto.randomUUID()}@example.com`;
    const reply = await link(await signUp(other), { sub, email: other });
    expect([reply.status, code(reply)]).toEqual([409, 'google_in_use']);
  });

  it('does not replace a connected Google account', async () => {
    const account = await withGoogle('Google shop');
    const reply = await link(account, { sub: crypto.randomUUID(), email });
    expect([reply.status, code(reply)]).toEqual([409, 'google_already_connected']);
  });
});
