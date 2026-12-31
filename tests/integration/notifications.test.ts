import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAnswers, createFakeEmbeddings } from '../../src/ai/fake.js';
import { createAgent } from '../../src/chat/agent.js';
import { createSearch } from '../../src/chat/search.js';
import { createChatService } from '../../src/chat/service.js';
import { createDatabase } from '../../src/db/client.js';
import { createLogger } from '../../src/lib/logger.js';
import type { Push } from '../../src/notifications/push.js';
import { createNotificationService } from '../../src/notifications/service.js';
import { accessTokens, buildApp } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const logger = createLogger({ level: 'silent' });
const send = vi.fn<Push['send']>();
const service = createNotificationService({ database, push: { publicKey: 'key', send }, logger });
const agent = createAgent(
  createSearch(database, createFakeEmbeddings()),
  [createFakeAnswers()],
  logger,
);
const chat = createChatService({
  database,
  agent,
  listen: null,
  dailyAnswerLimit: 1000,
  notify: service.notify,
});
const app = buildApp({ notifications: service });

type Identity = { tenantId: string; userId: string };
let a: Identity;
let b: Identity;

const addShop = async (): Promise<Identity> => {
  const { id: tenantId } = await owner.tenant.create({
    data: { name: 'Shop', slug: crypto.randomUUID() },
  });
  const { id: userId } = await owner.user.create({
    data: {
      role: 'owner',
      tenantId,
      email: `${crypto.randomUUID()}@example.com`,
      passwordHash: 'x',
    },
  });
  return { tenantId, userId };
};
const device = (name: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
  keys: {
    p256dh: randomBytes(65).toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  },
});
const call = async (who: Identity, method: 'get' | 'post' | 'delete', body?: object) => {
  const token = await accessTokens.sign(who);
  const pending = request(app)[method]('/api/v1/notifications');
  void pending.set('Authorization', `Bearer ${token}`);
  return body ? pending.send(body) : pending;
};
/** What each device was told, without the first notice that says that it works. */
const notices = () =>
  send.mock.calls
    .map(([{ endpoint }, text]) => ({
      device: endpoint.split('/').at(-1),
      ...(JSON.parse(text) as { title: string; body: string; path: string; tag: string }),
    }))
    .filter(({ tag }) => tag !== 'welcome');

beforeAll(async () => {
  [a, b] = await Promise.all([addShop(), addShop()]);
});
beforeEach(async () => {
  await owner.pushSubscription.deleteMany();
  send.mockReset().mockResolvedValue('sent');
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a.tenantId, b.tenantId] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

describe('notifications', () => {
  it('gives the key, and proves at once that a new device works', async () => {
    expect((await call(a, 'get')).body).toEqual({ publicKey: 'key' });
    expect((await call(a, 'post', device('phone'))).status).toBe(204);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[1]).toContain('Notifications are on');
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
  });

  it('tells only the devices of this business about a ticket', async () => {
    await call(a, 'post', device('phone'));
    await call(a, 'post', device('laptop'));
    await call(b, 'post', device('other-shop'));
    const identity = { tenantId: a.tenantId, conversationId: crypto.randomUUID() };
    const message = `Please call me. ${'ক'.repeat(200)}`;
    await chat.openTicket(identity, 'web', { message, contact: 'rina@example.com' });
    await vi.waitFor(() => expect(notices()).toHaveLength(2));
    expect(
      notices()
        .map(({ device }) => device)
        .sort(),
    ).toEqual(['laptop', 'phone']);
    const [first] = notices();
    expect(first).toMatchObject({ title: 'New ticket', path: '/dashboard/tickets' });
    expect([...(first?.body ?? '')]).toHaveLength(141);
    // The contact stays in the ticket.
    expect(JSON.stringify(notices())).not.toContain('rina@example.com');
  });

  it('tells about a question that needs a person, but not about an answered one', async () => {
    await call(a, 'post', device('phone'));
    const identity = { tenantId: a.tenantId, conversationId: crypto.randomUUID() };
    await chat.send(identity, 'web', 'Hello');
    await chat.send(identity, 'web', 'Do you sell motorbikes?');
    await vi.waitFor(() => expect(notices()).toHaveLength(1));
    expect(notices()[0]).toMatchObject({
      title: 'A customer needs a person',
      body: 'Do you sell motorbikes?',
      path: `/dashboard/conversations/${identity.conversationId}`,
    });
    // While a person answers, each message of the customer is for this person.
    await owner.conversation.updateMany({
      data: { agentPausedUntil: new Date(Date.now() + 60_000) },
    });
    await chat.send(identity, 'web', 'Thanks');
    await vi.waitFor(() => expect(notices()).toHaveLength(2));
    expect(notices()[1]).toMatchObject({ title: 'A customer wrote to you', body: 'Thanks' });
  });

  it('forgets a device that is gone, and keeps one that only failed', async () => {
    for (const name of ['gone', 'busy', 'fine']) await call(a, 'post', device(name));
    send.mockImplementation(({ endpoint }) =>
      Promise.resolve(
        endpoint.endsWith('gone') ? 'gone' : endpoint.endsWith('busy') ? 'failed' : 'sent',
      ),
    );
    service.notify(a.tenantId, { title: 'Hi', text: 'x', path: '/', tag: 't' });
    await vi.waitFor(async () => expect(await owner.pushSubscription.count()).toBe(2));
  });

  it('keeps one row for each device, ten at most, and stops when asked', async () => {
    await call(a, 'post', device('phone'));
    await call(a, 'post', device('phone'));
    expect(await owner.pushSubscription.count()).toBe(1);
    for (let i = 0; i < 11; i++) await call(a, 'post', device(`d${i}`));
    expect(await owner.pushSubscription.count()).toBe(10);

    const { endpoint } = device('d10');
    expect((await call(b, 'delete', { endpoint })).status).toBe(204);
    expect(await owner.pushSubscription.count()).toBe(10);
    await call(a, 'delete', { endpoint });
    expect(await owner.pushSubscription.count()).toBe(9);
    expect(
      (await call(a, 'post', { ...device('x'), endpoint: 'https://localhost/x' })).status,
    ).toBe(400);
  });
});
