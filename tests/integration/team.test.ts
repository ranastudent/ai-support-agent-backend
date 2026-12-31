import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthService } from '../../src/auth/service.js';
import { createConversationService } from '../../src/chat/conversations.js';
import { createDatabase } from '../../src/db/client.js';
import { withTenant } from '../../src/db/tenant.js';
import { createOrderService } from '../../src/orders/service.js';
import type { NewInvitation, Team } from '../../src/team/schemas.js';
import { createTeamService } from '../../src/team/service.js';
import { accessTokens, buildApp } from '../build-app.js';
import { createFakeGoogle } from '../fake-google.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const app = buildApp({
  service: createAuthService(database),
  team: createTeamService(database, accessTokens),
  conversations: createConversationService(database, () => Promise.resolve()),
  orders: createOrderService(database),
});
const made: string[] = [];
const PASSWORD = 'a long password';

type Method = 'get' | 'post' | 'patch' | 'delete';
const call = async (token: string, method: Method, path: string, body?: object) =>
  request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
const newEmail = () => `team-${crypto.randomUUID()}@example.com`;
const tokenOf = (response: request.Response) =>
  (response.body as { accessToken: string }).accessToken;

async function createShop(businessName = 'Shop A') {
  const response = await request(app)
    .post('/api/v1/auth/signup')
    .send({ businessName, email: newEmail(), password: PASSWORD });
  const token = tokenOf(response);
  made.push((await accessTokens.verify(token))?.tenantId ?? '');
  return token;
}
const invite = async (token: string, role = 'staff', name = 'Karim') =>
  (await call(token, 'post', '/team/invitations', { name, role })).body as NewInvitation;
const join = (token: string, email = newEmail()) =>
  request(app).post('/api/v1/auth/join').send({ token, email, password: PASSWORD });
const getTeam = async (token: string) => (await call(token, 'get', '/team')).body as Team;

let boss: string;
beforeEach(async () => {
  boss = await createShop();
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: made } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

describe('an invitation', () => {
  it('lets one person join with the role that the owner chose', async () => {
    const { token } = await invite(boss, 'manager');
    const info = await request(app).post('/api/v1/auth/invitation').send({ token });
    expect(info.body).toEqual({ businessName: 'Shop A', name: 'Karim', role: 'manager' });

    const joined = await join(token);
    expect(joined.status).toBe(201);
    expect((await call(tokenOf(joined), 'get', '/me')).body).toMatchObject({
      user: { name: 'Karim', role: 'manager' },
      business: { name: 'Shop A' },
    });
    expect((await join(token)).body).toMatchObject({ error: { code: 'invitation_invalid' } });
    const { members, invitations } = await getTeam(boss);
    expect(members.map(({ role }) => role)).toEqual(['owner', 'manager']);
    expect(invitations).toEqual([]);
  });

  it('works for only one of two people at the same moment', async () => {
    const { token } = await invite(boss);
    const both = await Promise.all([join(token), join(token)]);
    expect(both.map(({ status }) => status).sort()).toEqual([201, 404]);
    expect((await getTeam(boss)).members).toHaveLength(2);
  });

  it('stays usable when the email is taken', async () => {
    const { token } = await invite(boss);
    const email = newEmail();
    await join((await invite(boss)).token, email);
    expect((await join(token, email)).body).toMatchObject({
      error: { code: 'email_taken' },
    });
    expect((await join(token)).status).toBe(201);
  });

  it('does not work after it was cancelled, when it is old, or when it is changed', async () => {
    const cancelled = await invite(boss);
    await call(boss, 'delete', `/team/invitations/${cancelled.id}`);
    expect((await join(cancelled.token)).status).toBe(404);

    const old = await invite(boss);
    await owner.invitation.update({
      where: { id: old.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await join(old.token)).status).toBe(404);
    expect((await getTeam(boss)).invitations).toEqual([]);

    // The tenant in front of the token only says where to look.
    const { token } = await invite(boss);
    const other = (await accessTokens.verify(await createShop('Shop B')))?.tenantId ?? '';
    expect((await join(token.replace(/^[^.]+/, other))).status).toBe(404);
    expect((await join('nonsense')).status).toBe(404);
  });

  it('is never for an owner, and a team has a limit', async () => {
    const response = await call(boss, 'post', '/team/invitations', { name: 'X', role: 'owner' });
    expect(response.status).toBe(400);
    for (let index = 0; index < 9; index += 1) await invite(boss);
    const full = await call(boss, 'post', '/team/invitations', { name: 'X', role: 'staff' });
    expect(full.body).toMatchObject({ error: { code: 'team_full' } });
  });

  it('works with a Google account', async () => {
    const { verifyGoogle, sign } = await createFakeGoogle();
    const withGoogle = buildApp({
      auth: {
        service: createAuthService(database),
        accessTokens,
        secureCookies: true,
        verifyGoogle,
      },
    });
    const email = newEmail();
    const { token } = await invite(boss);
    const credential = await sign({ sub: crypto.randomUUID(), email });
    const joined = await request(withGoogle)
      .post('/api/v1/auth/google/join')
      .send({ token, credential });
    expect(joined.status).toBe(201);
    expect((await getTeam(boss)).members[1]).toMatchObject({ email, role: 'staff' });
  });
});

describe('what each role may do', () => {
  it('is checked on every route', async () => {
    const staff = tokenOf(await join((await invite(boss)).token));
    const manager = tokenOf(await join((await invite(boss, 'manager')).token));
    const allowed = async (token: string, method: Method, path: string) =>
      (await call(token, method, path)).status !== 403;
    const id = crypto.randomUUID();
    const rights: [Method, string, boolean, boolean][] = [
      ['get', '/conversations', true, true],
      ['patch', `/conversations/${id}`, true, true],
      ['post', `/conversations/${id}/messages`, true, true],
      ['delete', `/conversations/${id}`, false, true],
      ['get', '/tickets', true, true],
      ['get', '/orders', true, true],
      ['patch', `/orders/${id}`, true, true],
      ['get', '/orders/csv', false, true],
      ['post', '/orders/csv', false, true],
      ['post', '/orders/demo', false, true],
      ['get', '/shop', false, true],
      ['put' as Method, '/shop', false, true],
      ['get', '/shop/products/csv', false, true],
      ['get', '/documents', false, true],
      ['get', '/teaching', false, true],
      ['get', '/widget-settings', false, true],
      ['get', '/report', false, true],
      ['get', '/usage', false, true],
      ['get', '/channels', false, false],
      ['get', '/team', false, false],
      ['post', '/team/invitations', false, false],
      ['get', '/business/export', false, false],
      ['delete', '/business', false, false],
    ];
    for (const [method, path, forStaff, forManager] of rights) {
      const got = [await allowed(staff, method, path), await allowed(manager, method, path)];
      expect([`${method} ${path}`, ...got]).toEqual([`${method} ${path}`, forStaff, forManager]);
    }
  });

  it('changes at once, also for a login that is open', async () => {
    const joined = await join((await invite(boss, 'manager')).token);
    const manager = tokenOf(joined);
    const cookie = joined.headers['set-cookie'] ?? '';
    const id = (await getTeam(boss)).members[1]?.id ?? '';
    expect((await call(boss, 'patch', `/team/members/${id}`, { role: 'staff' })).status).toBe(204);
    expect((await call(manager, 'get', '/orders/csv')).status).toBe(401);

    const again = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect((await call(tokenOf(again), 'get', '/orders')).status).toBe(200);
    expect((await call(tokenOf(again), 'get', '/orders/csv')).status).toBe(403);
  });

  it('ends at once for a member who is removed', async () => {
    const email = newEmail();
    const joined = await join((await invite(boss)).token, email);
    const cookie = joined.headers['set-cookie'] ?? '';
    const id = (await getTeam(boss)).members[1]?.id ?? '';
    expect((await call(boss, 'delete', `/team/members/${id}`)).status).toBe(204);

    expect((await call(tokenOf(joined), 'get', '/orders')).status).toBe(401);
    const again = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(again.status).toBe(401);
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(login.status).toBe(401);
  });

  it('never touches the owner or another team', async () => {
    const me = (await getTeam(boss)).members[0]?.id ?? '';
    expect((await call(boss, 'delete', `/team/members/${me}`)).status).toBe(404);
    expect((await call(boss, 'patch', `/team/members/${me}`, { role: 'staff' })).status).toBe(404);

    const other = await createShop('Shop B');
    await join((await invite(other)).token);
    const theirs = (await getTeam(other)).members[1]?.id ?? '';
    expect((await call(boss, 'delete', `/team/members/${theirs}`)).status).toBe(404);
    expect((await getTeam(other)).members).toHaveLength(2);

    // The database refuses it too, whatever the code asks for.
    const { tenantId = '' } = (await accessTokens.verify(boss)) ?? {};
    const { count } = await withTenant(database, tenantId, (tx) => tx.user.deleteMany());
    expect(count).toBe(0);
  });
});
