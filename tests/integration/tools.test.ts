import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeAnswers, createFakeEmbeddings } from '../../src/ai/fake.js';
import { createAgent } from '../../src/chat/agent.js';
import { createConversationService } from '../../src/chat/conversations.js';
import type { Chat, MessageInfo } from '../../src/chat/schemas.js';
import { createSearch } from '../../src/chat/search.js';
import { createChatService } from '../../src/chat/service.js';
import { createDatabase } from '../../src/db/client.js';
import { withTenant } from '../../src/db/tenant.js';
import { createLogger } from '../../src/lib/logger.js';
import type { OrderInfo } from '../../src/orders/schemas.js';
import { createOrderService } from '../../src/orders/service.js';
import type { TicketList } from '../../src/tickets/schemas.js';
import { createTicketService } from '../../src/tickets/service.js';
import type { Usage } from '../../src/usage/schemas.js';
import { createUsageService } from '../../src/usage/service.js';
import { accessTokens, buildApp, chatTokens } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const logger = createLogger({ level: 'silent' });
const search = createSearch(database, createFakeEmbeddings());
const agent = createAgent(search, [createFakeAnswers()], logger);

/** No person takes over in these tests, so there is always an answer. */
type Answer = { status: string; message: MessageInfo };

let app: ReturnType<typeof buildApp>;
let a: string;
let b: string;

function build(dailyAnswerLimit: number) {
  return buildApp({
    chat: {
      service: createChatService({ database, agent, listen: null, dailyAnswerLimit }),
      tokens: chatTokens,
    },
    conversations: createConversationService(database, () =>
      Promise.reject(new Error('Not in use')),
    ),
    orders: createOrderService(database),
    tickets: createTicketService(database),
    usage: createUsageService(database),
  });
}

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'Shop A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'Shop B', slug: crypto.randomUUID() } })).id;
  await createOrderService(database).addDemoOrders(a);
});
beforeEach(async () => {
  await owner.conversation.deleteMany();
  await owner.usageDaily.deleteMany();
  app = build(1000);
});
afterAll(async () => {
  // Also proves that a business with proven orders can be deleted.
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

const call = async (
  tenantId: string,
  method: 'get' | 'post' | 'patch',
  path: string,
  body = {},
) => {
  const token = await accessTokens.sign({ userId: crypto.randomUUID(), tenantId });
  const pending = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  return method === 'get' ? pending : pending.send(body);
};
const startChat = (tenantId = a) =>
  chatTokens.sign({ tenantId, conversationId: crypto.randomUUID() });
const post = (token: string, path: string, body: object) =>
  request(app).post(`/api/v1/chat${path}`).set('Authorization', `Bearer ${token}`).send(body);
const say = async (token: string, text: string) =>
  (await post(token, '/messages', { text })).body as Answer;
const contact = 'tanvir@example.com';

describe('order check', () => {
  it('asks for a proof, shows the order, and then lets the agent use it', async () => {
    const token = await startChat();
    const asked = await say(token, 'Where is my order DT-1002?');
    expect(asked.message.form).toEqual({ type: 'order', value: 'DT-1002' });
    expect(asked.message.text).not.toMatch(/on the way|green tea/);

    const shown = await post(token, '/order', { orderNumber: 'dt 1002', contact });
    expect(shown.status).toBe(201);
    expect((shown.body as Answer).message.text).toMatch(/^Order DT-1002 is on the way/);

    const again = await say(token, 'Is my order late?');
    expect(again.message).toMatchObject({
      outcome: 'answered',
      sources: [{ document: 'Order DT-1002', quote: 'Order status: on the way' }],
    });
    // The contact is nowhere in the conversation.
    const saved = await owner.message.findMany({ include: { toolCalls: true, sources: true } });
    expect(JSON.stringify(saved)).not.toMatch(/tanvir|01000001002/i);
  });

  it('answers a wrong number and a wrong contact in the same way', async () => {
    const token = await startChat();
    const tries = [
      { orderNumber: 'DT-9999', contact },
      { orderNumber: 'DT-1002', contact: 'nadia@example.com' },
      { orderNumber: 'DT-1001', contact },
    ];
    const replies = [];
    for (const form of tries) {
      const reply = await post(token, '/order', form);
      replies.push({ status: reply.status, body: reply.body as unknown });
    }
    expect(replies[0]?.status).toBe(404);
    expect(replies[1]).toEqual(replies[0]);
    expect(replies[2]).toEqual(replies[0]);
    expect(await owner.message.count()).toBe(0);
  });

  it('does not find an order of another business', async () => {
    const reply = await post(await startChat(b), '/order', { orderNumber: 'DT-1002', contact });
    expect(reply.status).toBe(404);
    expect((await say(await startChat(b), 'Where is my order DT-1002?')).message.form?.type).toBe(
      'ticket',
    );
  });

  it('does not carry the proof into another conversation', async () => {
    const first = await startChat();
    await post(first, '/order', { orderNumber: 'DT-1002', contact });
    const other = await say(await startChat(), 'Where is my order DT-1002?');
    expect(other.message.form?.type).toBe('order');
  });

  it('stops guessing the contact of one order, also from new chats', async () => {
    const guess = async (index: number) => {
      const form = { orderNumber: 'DT-1003', contact: `guess${index}@example.com` };
      return (await post(await startChat(), '/order', form)).status;
    };
    for (let i = 0; i < 10; i++) expect(await guess(i)).toBe(404);
    expect(await guess(10)).toBe(429);
  });

  it('checks the fields', async () => {
    const reply = await post(await startChat(), '/order', { orderNumber: ' ', contact: 'me' });
    expect(reply.status).toBe(400);
    expect((reply.body as { error: { fields: object } }).error.fields).toEqual({
      orderNumber: 'Enter the order number.',
      contact: 'Enter a full email or phone number.',
    });
  });
});

describe('tickets', () => {
  it('sends a request to the team and keeps the contact out of the chat', async () => {
    const token = await startChat();
    const asked = await say(token, 'The cup arrived broken');
    expect(asked).toMatchObject({ status: 'open', message: { form: { type: 'ticket' } } });
    const form = { message: 'The cup arrived broken', contact: '01000009999' };
    const sent = (await post(token, '/ticket', form)).body as Answer;
    expect(sent.status).toBe('needs_human');

    const { tickets, open } = (await call(a, 'get', '/tickets')).body as TicketList;
    expect(open).toBe(1);
    expect(tickets[0]).toMatchObject({ ...form, status: 'open' });
    expect(sent.message.text).toContain(tickets[0]?.reference);
    const chat = await request(app)
      .get('/api/v1/chat/messages')
      .set('Authorization', `Bearer ${token}`);
    expect((chat.body as Chat).messages).toHaveLength(4);
    expect(JSON.stringify(chat.body)).not.toMatch(/01000009999/);

    const path = `/tickets/${tickets[0]?.id}`;
    expect((await call(b, 'patch', path, { status: 'closed' })).status).toBe(404);
    expect((await call(b, 'get', '/tickets')).body).toMatchObject({ tickets: [], open: 0 });
    expect((await call(a, 'patch', path, { status: 'closed' })).status).toBe(204);
    expect((await call(a, 'get', '/tickets?status=open')).body).toMatchObject({ tickets: [] });
    expect((await call(a, 'patch', '/tickets/nonsense', { status: 'closed' })).status).toBe(404);
  });
});

describe('orders of the owner', () => {
  it('adds the demo orders once, and only to this business', async () => {
    const before = (await call(a, 'get', '/orders')).body as { orders: OrderInfo[] };
    const after = await call(a, 'post', '/orders/demo');
    expect(after.status).toBe(201);
    expect(after.body).toEqual(before);
    expect(before.orders).toHaveLength(4);
    expect((await call(b, 'get', '/orders')).body).toEqual({ orders: [] });
  });
});

describe('daily limits', () => {
  const usage = async (tenantId = a) => (await call(tenantId, 'get', '/usage')).body as Usage;

  it('counts answers, and asks no model after the limit of the business', async () => {
    await owner.tenant.update({ where: { id: a }, data: { dailyAnswerCap: 2 } });
    const token = await startChat();
    await say(token, 'hello');
    await say(token, 'hello');
    const refused = await say(token, 'hello');
    expect(refused).toMatchObject({
      status: 'needs_human',
      message: { outcome: 'handover', form: { type: 'ticket' } },
    });
    expect(refused.message.text).toMatch(/limit for today/);
    const { today, days, replies } = await usage();
    expect(today).toEqual({ answers: 2, limit: 2 });
    expect(days).toHaveLength(14);
    expect(days.at(-1)).toMatchObject({ answers: 2, aiRequests: 2 });
    expect(replies).toMatchObject({ conversation: 2, handover: 0 });
    expect((await say(await startChat(b), 'hello')).message.outcome).toBe('conversation');
    await owner.tenant.update({ where: { id: a }, data: { dailyAnswerCap: 100 } });
  });

  it('stops all businesses at the limit of the app, also at the same moment', async () => {
    app = build(3);
    const replies = await Promise.all(
      [a, b, a, b, a].map(async (tenant) => say(await startChat(tenant), 'hello')),
    );
    const outcomes = replies.map(({ message }) => message.outcome);
    expect(outcomes.filter((outcome) => outcome === 'conversation')).toHaveLength(3);
    expect(outcomes.filter((outcome) => outcome === 'handover')).toHaveLength(2);
  });

  it('cannot be lowered by the API role', async () => {
    await say(await startChat(), 'hello');
    const lower = withTenant(database, a, (tx) =>
      tx.usageDaily.updateMany({ data: { answers: 0 } }),
    );
    await expect(lower).rejects.toThrow(/permission denied/);
    expect(await withTenant(database, b, (tx) => tx.usageDaily.count())).toBe(0);
  });
});
