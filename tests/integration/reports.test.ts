import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeAnswers, createFakeEmbeddings } from '../../src/ai/fake.js';
import { createAgent } from '../../src/chat/agent.js';
import { createConversationService } from '../../src/chat/conversations.js';
import { createSearch } from '../../src/chat/search.js';
import { createChatService } from '../../src/chat/service.js';
import type { ChatIdentity } from '../../src/chat/tokens.js';
import { createDatabase } from '../../src/db/client.js';
import { createLogger } from '../../src/lib/logger.js';
import type { Report } from '../../src/reports/schemas.js';
import { createReportService } from '../../src/reports/service.js';
import { accessTokens, buildApp, chatTokens } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const logger = createLogger({ level: 'silent' });
const search = createSearch(database, createFakeEmbeddings());
const chat = createChatService({
  database,
  agent: createAgent(search, [createFakeAnswers()], logger),
  listen: null,
  dailyAnswerLimit: 1000,
});
const conversations = createConversationService(database, () => Promise.resolve());
const build = () =>
  buildApp({
    conversations,
    reports: createReportService(database),
    chat: { service: chat, tokens: chatTokens },
  });
let app = build();
let a: string;
let b: string;

const newChat = (tenantId = a): ChatIdentity => ({
  tenantId,
  conversationId: crypto.randomUUID(),
});
const rate = async (identity: ChatIdentity, body: object) =>
  request(app)
    .put('/api/v1/chat/rating')
    .set('Authorization', `Bearer ${await chatTokens.sign(identity)}`)
    .send(body);
const get = async (path: string, tenantId = a) =>
  request(app)
    .get(`/api/v1${path}`)
    .set(
      'Authorization',
      `Bearer ${await accessTokens.sign({ userId: crypto.randomUUID(), tenantId })}`,
    );
const report = async (tenantId = a) => (await get('/report', tenantId)).body as Report;

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'Shop A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'Shop B', slug: crypto.randomUUID() } })).id;
});
beforeEach(async () => {
  await owner.conversation.deleteMany({ where: { tenantId: { in: [a, b] } } });
  app = build();
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

describe('ratings', () => {
  it('saves the stars, and the customer can change them', async () => {
    const identity = newChat();
    expect((await rate(identity, { stars: 4 })).status).toBe(404);
    await chat.send(identity, 'web', 'Hello');
    expect((await rate(identity, { stars: 2, comment: ' Too slow ' })).status).toBe(204);
    expect((await chat.getChat(identity)).rating).toBe(2);
    await rate(identity, { stars: 5 });
    const path = `/conversations/${identity.conversationId}`;
    expect((await get(path)).body).toMatchObject({ rating: 5, ratingComment: 'Too slow' });
  });

  it.each([{ stars: 0 }, { stars: 6 }, { stars: 2.5 }, {}, { stars: 1, comment: 'x'.repeat(501) }])(
    'refuses %j',
    async (body) => {
      expect((await rate(newChat(), body)).status).toBe(400);
    },
  );
});

describe('report', () => {
  it('is empty for a new business', async () => {
    const empty = {
      conversations: 0,
      withoutPerson: 0,
      tickets: 0,
      ratings: 0,
      averageRating: null,
    };
    expect(await report()).toEqual({
      current: empty,
      previous: empty,
      stars: [0, 0, 0, 0, 0],
      hours: Array(24).fill(0),
      channels: [],
      poor: [],
    });
  });

  it('counts chats, people and stars, and only of this business', async () => {
    const [good, bad, old] = [newChat(), newChat(), newChat()];
    await chat.send(good, 'web', 'Hello');
    await rate(good, { stars: 5 });
    await chat.send(bad, 'web', 'Do you sell motorbikes?');
    await chat.openTicket(bad, 'web', { message: 'Call me', contact: 'rina@example.com' });
    await rate(bad, { stars: 2, comment: 'No answer' });
    await chat.send(old, 'web', 'Hello');
    const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60_000);
    await owner.conversation.update({
      where: { id: old.conversationId },
      data: { createdAt: longAgo },
    });
    const other = newChat(b);
    await chat.send(other, 'web', 'Hello');
    await rate(other, { stars: 1 });

    expect(await report()).toMatchObject({
      current: { conversations: 2, withoutPerson: 1, tickets: 1, ratings: 2, averageRating: 3.5 },
      previous: { conversations: 1, withoutPerson: 1, ratings: 0, averageRating: null },
      stars: [0, 1, 0, 0, 1],
      channels: [{ channel: 'web', conversations: 2 }],
      poor: [{ conversationId: bad.conversationId, stars: 2, comment: 'No answer' }],
    });
  });

  it('shows the busy hours in the time of the owner', async () => {
    const identity = newChat();
    await chat.send(identity, 'web', 'Hello');
    await owner.message.updateMany({
      where: { conversationId: identity.conversationId },
      data: { createdAt: new Date(new Date().setUTCHours(0, 30, 0, 0)) },
    });
    const { hours } = (await get('/report?timeZone=Asia/Dhaka')).body as Report;
    expect(hours[6]).toBe(1);
    expect((await get('/report?timeZone=Mars/Base')).status).toBe(400);
    expect((await request(app).get('/api/v1/report')).status).toBe(401);
  });
});
