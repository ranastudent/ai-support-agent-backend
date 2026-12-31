import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../../src/auth/password.js';
import { createBusinessService } from '../../src/business/service.js';
import { createConversationService } from '../../src/chat/conversations.js';
import { createChatService } from '../../src/chat/service.js';
import { createDatabase } from '../../src/db/client.js';
import { accessTokens, buildApp, chatTokens } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const disconnect = vi.fn(() => Promise.resolve());
const build = () =>
  buildApp({
    business: createBusinessService(database, disconnect),
    conversations: createConversationService(database, () => Promise.resolve()),
    chat: {
      service: createChatService({ database, agent: null, listen: null, dailyAnswerLimit: 10 }),
      tokens: chatTokens,
    },
  });
let app = build();
const made: string[] = [];

/** A business that uses every table with customer data. */
async function createShop(name: string, password?: string) {
  const { id: tenantId } = await owner.tenant.create({
    data: { name, slug: crypto.randomUUID() },
  });
  made.push(tenantId);
  const user = await owner.user.create({
    data: {
      role: 'owner',
      tenantId,
      email: `${tenantId}@example.com`,
      ...(password
        ? { passwordHash: await hashPassword(password) }
        : { googleId: crypto.randomUUID() }),
    },
  });
  await owner.product.create({ data: { tenantId, name: 'Clay cup', priceTaka: 80 } });
  const order = await owner.order.create({
    data: {
      tenantId,
      number: 'W-1001',
      customerName: 'Rahim',
      phone: '01712345678',
      status: 'processing',
      items: '1 × Clay cup',
      totalTaka: 80,
    },
  });
  const document = await owner.document.create({
    data: { tenantId, filename: 'faq.txt', type: 'text', contentHash: tenantId, status: 'ready' },
  });
  await owner.documentChunk.create({
    data: {
      tenantId,
      documentId: document.id,
      position: 0,
      content: `Facts of ${name}`,
      tokenCount: 3,
    },
  });
  const conversation = await owner.conversation.create({ data: { tenantId, channel: 'web' } });
  const conversationId = conversation.id;
  const message = await owner.message.create({
    data: {
      tenantId,
      conversationId,
      role: 'customer',
      content: `Hello ${name}`,
      orderId: order.id,
    },
  });
  await owner.picture.create({
    data: { tenantId, messageId: message.id, mimeType: 'image/png', image: Buffer.from('x') },
  });
  await owner.ticket.create({
    data: { tenantId, conversationId, message: 'Call me', contact: '01712345678' },
  });
  const token = await accessTokens.sign({ tenantId, userId: user.id });
  return { tenantId, conversationId, token };
}

const remove = (path: string, token: string, body?: object) =>
  request(app).delete(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);

beforeEach(() => {
  app = build();
  disconnect.mockClear();
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: made } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

describe('the data of a business', () => {
  it('can be downloaded, without the data of others and without secrets', async () => {
    const mine = await createShop('Shop A', 'a long password');
    await createShop('Shop B');
    const { status, headers, text } = await request(app)
      .get('/api/v1/business/export')
      .set('Authorization', `Bearer ${mine.token}`);
    expect(status).toBe(200);
    expect(headers['content-disposition']).toContain('my-business.json');
    expect(JSON.parse(text)).toMatchObject({
      business: { name: 'Shop A', products: [{ name: 'Clay cup', priceTaka: 80 }] },
      orders: [{ number: 'W-1001' }],
      documents: [{ filename: 'faq.txt', passages: ['Facts of Shop A'] }],
      conversations: [
        { messages: [{ content: 'Hello Shop A' }], tickets: [{ contact: '01712345678' }] },
      ],
    });
    expect(text).not.toContain('Shop B');
    expect(text).not.toContain('scrypt');
  });

  it('holds every conversation, also when there are many', async () => {
    const { tenantId, token } = await createShop('Busy shop');
    await owner.conversation.createMany({
      data: Array.from({ length: 120 }, () => ({ tenantId, channel: 'web' as const })),
    });
    const { text } = await request(app)
      .get('/api/v1/business/export')
      .set('Authorization', `Bearer ${token}`);
    const ids = (JSON.parse(text) as { conversations: { id: string }[] }).conversations.map(
      ({ id }) => id,
    );
    expect(new Set(ids).size).toBe(121);
    expect(ids).toHaveLength(121);
  });

  it('is deleted only with the right name and password', async () => {
    const { tenantId, token } = await createShop('Shop A', 'a long password');
    const wrongName = await remove('/business', token, { businessName: 'Shop' });
    expect(wrongName.body).toMatchObject({ error: { code: 'invalid_input' } });
    const noPassword = await remove('/business', token, { businessName: 'Shop A' });
    expect(noPassword.status).toBe(400);
    expect(await owner.tenant.count({ where: { id: tenantId } })).toBe(1);
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('is deleted completely, and another business loses nothing', async () => {
    const mine = await createShop('Shop A', 'a long password');
    const other = await createShop('Shop B');
    const body = { businessName: 'Shop A', password: 'a long password' };
    expect((await remove('/business', mine.token, body)).status).toBe(204);
    expect(disconnect).toHaveBeenCalledWith(mine.tenantId);

    const count = async (tenantId: string) => {
      const where = { where: { tenantId } };
      return Promise.all([
        owner.user.count(where),
        owner.product.count(where),
        owner.order.count(where),
        owner.document.count(where),
        owner.documentChunk.count(where),
        owner.conversation.count(where),
        owner.message.count(where),
        owner.picture.count(where),
        owner.ticket.count(where),
      ]);
    };
    expect(await count(mine.tenantId)).toEqual(Array(9).fill(0));
    expect(await count(other.tenantId)).toEqual(Array(9).fill(1));
    expect((await remove('/business', mine.token, body)).status).toBe(401);
  });

  it('is deleted without a password when the account has only Google', async () => {
    const { token } = await createShop('Google shop');
    expect((await remove('/business', token, { businessName: 'Google shop' })).status).toBe(204);
  });
});

describe('one conversation', () => {
  it('can be deleted by its owner only, and the order stays', async () => {
    const mine = await createShop('Shop A');
    const other = await createShop('Shop B');
    const path = `/conversations/${mine.conversationId}`;
    expect((await remove(path, other.token)).status).toBe(404);
    expect((await remove(path, mine.token)).status).toBe(204);
    expect((await remove(path, mine.token)).status).toBe(404);
    const where = { where: { tenantId: mine.tenantId } };
    expect(await owner.message.count(where)).toBe(0);
    expect(await owner.ticket.count(where)).toBe(0);
    expect(await owner.order.count(where)).toBe(1);
  });

  it('can be deleted by the customer', async () => {
    const { tenantId, conversationId } = await createShop('Shop A');
    const token = await chatTokens.sign({ tenantId, conversationId });
    expect((await remove('/chat/messages', token)).status).toBe(204);
    expect(await owner.conversation.count({ where: { tenantId } })).toBe(0);
    const chat = await request(app)
      .get('/api/v1/chat/messages')
      .set('Authorization', `Bearer ${token}`);
    expect(chat.body).toMatchObject({ messages: [] });
  });
});
