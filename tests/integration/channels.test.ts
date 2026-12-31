import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAnswers, createFakeEmbeddings } from '../../src/ai/fake.js';
import { createMessenger } from '../../src/channels/messenger.js';
import { createChannelRunner } from '../../src/channels/runner.js';
import type { ChannelInfo, ChannelList } from '../../src/channels/schemas.js';
import { createChannelService } from '../../src/channels/service.js';
import { createTelegram } from '../../src/channels/telegram.js';
import { createAgent } from '../../src/chat/agent.js';
import { createSearch } from '../../src/chat/search.js';
import { createConversationService } from '../../src/chat/conversations.js';
import { createChatService } from '../../src/chat/service.js';
import { createDatabase } from '../../src/db/client.js';
import { createLogger } from '../../src/lib/logger.js';
import { createOrderService } from '../../src/orders/service.js';
import { accessTokens, buildApp, channelSecrets } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const logger = createLogger({ level: 'silent' });
const agent = createAgent(
  createSearch(database, createFakeEmbeddings()),
  [createFakeAnswers()],
  logger,
);
const adapters = { telegram: createTelegram(), messenger: createMessenger() };
const service = createChannelService({
  database,
  secrets: channelSecrets,
  adapters,
  publicUrl: 'https://api.example.com',
  logger,
});
const chat = createChatService({ database, agent, listen: null, dailyAnswerLimit: 1000 });

const BOT = '777:abcdefghijklmnopqrstuvwxyz_0123456789';
const PAGE = { token: 'page-token', appSecret: 'app-secret' };
const PAGE_ID = '555';

/** Stands in for Telegram and Meta. */
type Call = { host: string; method: string; body: Record<string, unknown> };
let outgoing: Call[];
let refuse: (call: Call) => Response | undefined;
const sent = () => outgoing.filter(({ method }) => method === 'sendMessage').map(textOf);
const textOf = ({ body }: Call) => body.text as string;
const pageSent = () =>
  outgoing.flatMap(({ body }) => (body.message as { text: string } | undefined)?.text ?? []);

let runner: ReturnType<typeof createChannelRunner>;
let app: ReturnType<typeof buildApp>;
let a: string;
let b: string;

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'Shop A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'Shop B', slug: crypto.randomUUID() } })).id;
  await createOrderService(database).addDemoOrders(a);
});
beforeEach(async () => {
  await owner.conversation.deleteMany();
  await owner.channelConnection.deleteMany();
  outgoing = [];
  refuse = () => undefined;
  vi.stubGlobal('fetch', (address: string, init: RequestInit = {}) => {
    const url = new URL(address);
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Call['body']) : {};
    const call = { host: url.host, method: url.pathname.split('/').at(-1) ?? '', body };
    outgoing.push(call);
    const answers: Record<string, object> = {
      getMe: { ok: true, result: { id: 777, is_bot: true, username: 'shop_a_bot' } },
      me: { id: PAGE_ID, name: 'Shop A Page' },
    };
    return Promise.resolve(refuse(call) ?? Response.json(answers[call.method] ?? { ok: true }));
  });
  runner = createChannelRunner({
    database,
    chat,
    channels: service,
    adapters,
    secrets: channelSecrets,
    logger,
    sendRetryMs: 1,
    orderLink: ({ conversationId }) =>
      Promise.resolve(`https://site.test/order.html#${conversationId}`),
  });
  app = buildApp({
    channels: { service, secrets: channelSecrets, wake: runner.wake },
    conversations: createConversationService(database, (...message) => service.deliver(...message)),
  });
});
afterEach(async () => {
  await runner.stop();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

const call = async (
  tenantId: string,
  method: 'get' | 'post' | 'delete',
  path: string,
  body = {},
) => {
  const token = await accessTokens.sign({ userId: crypto.randomUUID(), tenantId });
  const pending = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  return method === 'post' ? pending.send(body) : pending;
};
const connectBot = async (tenantId = a) =>
  (await call(tenantId, 'post', '/channels/telegram', { token: BOT })).body as ChannelInfo;
const connectPage = async () =>
  (await call(a, 'post', '/channels/messenger', PAGE)).body as ChannelInfo;

let updateId = 1000;
const update = (text: string | undefined, id = ++updateId, chatId = 42, type = 'private') => ({
  update_id: id,
  message: { chat: { id: chatId, type }, from: { is_bot: false }, text },
});
const deliver = (id: string, body: object, secret = channelSecrets.webhookSecret(id)) =>
  request(app)
    .post(`/api/v1/webhooks/telegram/${id}`)
    .set('X-Telegram-Bot-Api-Secret-Token', secret)
    .send(body);
const waitFor = (count: number, read = sent) =>
  vi.waitFor(() => expect(read()).toHaveLength(count), { timeout: 5000 });
/** Sends a message and returns the reply to it. */
const say = async (id: string, text: string) => {
  const before = sent().length;
  expect((await deliver(id, update(text))).status).toBe(200);
  await waitFor(before + 1);
  return sent().at(-1) ?? '';
};
const start = (id: string) => say(id, `/start ${channelSecrets.inviteCode(id)}`);

describe('connecting a bot', () => {
  it('sets the webhook, and keeps the token encrypted', async () => {
    const reply = await call(a, 'post', '/channels/telegram', { token: ` ${BOT} ` });
    expect(reply.status).toBe(201);
    const { id, ...info } = reply.body as ChannelInfo;
    expect(info).toMatchObject({
      channel: 'telegram',
      name: 'shop_a_bot',
      inviteLink: `https://t.me/shop_a_bot?start=${channelSecrets.inviteCode(id)}`,
      webhook: null,
    });
    expect(outgoing.find(({ method }) => method === 'setWebhook')?.body).toMatchObject({
      url: `https://api.example.com/api/v1/webhooks/telegram/${id}`,
      secret_token: channelSecrets.webhookSecret(id),
    });
    const saved = await owner.channelConnection.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify([saved, reply.body])).not.toContain(BOT.slice(4));
    expect(channelSecrets.decrypt(id, saved.encryptedSecret)).toContain(BOT);
    expect(() => channelSecrets.decrypt(crypto.randomUUID(), saved.encryptedSecret)).toThrow();
  });

  it('keeps one connection when the same bot is connected again', async () => {
    const { id } = await connectBot();
    expect((await connectBot()).id).toBe(id);
  });

  it('refuses a bot of another business, which stays invisible', async () => {
    const { id } = await connectBot();
    expect((await call(b, 'post', '/channels/telegram', { token: BOT })).status).toBe(409);
    expect(((await call(b, 'get', '/channels')).body as ChannelList).channels).toEqual([]);
    expect((await call(b, 'delete', `/channels/${id}`)).status).toBe(404);
  });

  it.each([
    ['a text that is no token', { token: 'hello' }, 400],
    ['a token that Telegram refuses', { token: BOT }, 400],
  ])('explains %s', async (_name, body, status) => {
    refuse = () => Response.json({ ok: false }, { status: 401 });
    expect((await call(a, 'post', '/channels/telegram', body)).status).toBe(status);
    expect(await owner.channelConnection.count()).toBe(0);
  });

  it('saves nothing when the webhook cannot be set', async () => {
    refuse = ({ method }) =>
      method === 'setWebhook' ? Response.json({}, { status: 500 }) : undefined;
    expect((await call(a, 'post', '/channels/telegram', { token: BOT })).status).toBe(502);
    expect(await owner.channelConnection.count()).toBe(0);
  });

  it('stops when the owner disconnects it', async () => {
    const { id } = await connectBot();
    expect((await call(a, 'delete', `/channels/${id}`)).status).toBe(204);
    expect(outgoing.at(-1)?.method).toBe('deleteWebhook');
    expect((await deliver(id, update('Hello'))).status).toBe(200);
    expect(await owner.channelEvent.count()).toBe(0);
  });
});

describe('a Telegram chat', () => {
  it('sends a link to the page where the customer fills in an order', async () => {
    const { id } = await connectBot();
    await start(id);
    await owner.product.create({ data: { tenantId: a, name: 'Green tea', priceTaka: 350 } });
    const deliveryAreas = [{ name: 'Dhaka', priceTaka: 60 }];
    await owner.shopSettings.create({ data: { tenantId: a, takesOrders: true, deliveryAreas } });

    const reply = await say(id, 'I want to buy green tea');
    const { id: conversation } = await owner.conversation.findFirstOrThrow();
    expect(reply).toContain(`https://site.test/order.html#${conversation}`);
    expect(reply).not.toContain('productId');
    await owner.shopSettings.deleteMany();
  });

  it('refuses a forged webhook', async () => {
    const { id } = await connectBot();
    const other = channelSecrets.webhookSecret(crypto.randomUUID());
    expect((await deliver(id, update('Hello'), other)).status).toBe(403);
    expect((await request(app).post(`/api/v1/webhooks/telegram/${id}`).send({})).status).toBe(403);
    expect(await owner.channelEvent.count()).toBe(0);
  });

  it('answers only people with the invitation', async () => {
    const { id } = await connectBot();
    expect(await say(id, 'Hello')).toMatch(/only people who opened it with an invitation/);
    expect(await say(id, '/start wrong')).toMatch(/only people who opened it with an invitation/);
    expect(await owner.conversation.count()).toBe(0);
    expect(await start(id)).toMatch(/Ask me anything about Shop A/);
    expect(await say(id, 'Hello')).not.toMatch(/invitation/);
    expect(await owner.conversation.findMany()).toMatchObject([
      { channel: 'telegram', tenantId: a, externalUserId: '42' },
    ]);
  });

  it('answers a repeated delivery once, and messages of one person in order', async () => {
    const { id } = await connectBot();
    await start(id);
    const first = update('Do you sell coffee?');
    await Promise.all([deliver(id, first), deliver(id, first), deliver(id, first)]);
    await deliver(id, update('And cups?'));
    await waitFor(3);
    await runner.stop();
    expect(sent()).toHaveLength(3);
    const messages = await owner.message.findMany({ orderBy: { createdAt: 'asc' } });
    expect(messages.map(({ role }) => role)).toEqual(['customer', 'agent', 'customer', 'agent']);
    const events = await owner.channelEvent.findMany();
    expect(events.map(({ status, text }) => [status, text])).toEqual(Array(3).fill(['done', null]));
  });

  it('checks an order without saving the contact', async () => {
    const { id } = await connectBot();
    await start(id);
    expect(await say(id, 'Where is my order DT-1002?')).toMatch(/DT-1002$/);
    expect(await say(id, 'nadia@example.com')).toMatch(/^No order matches/);
    expect(await say(id, 'it is tanvir@example.com.')).toMatch(/^Order DT-1002 is on the way/);
    const saved = await owner.message.findMany({ include: { toolCalls: true } });
    const events = await owner.channelEvent.findMany();
    expect(JSON.stringify([saved, events])).not.toMatch(/nadia|tanvir/i);
  });

  it('opens a ticket with the contact from the next message', async () => {
    const { id } = await connectBot();
    await start(id);
    const asked = await say(id, 'I want to talk to a person');
    expect(asked).toMatch(/email or phone number/);
    expect(await say(id, '০১৭১২-৩৪৫৬৭৮')).toMatch(/Its number is|এর নম্বর/);
    expect(await owner.ticket.findMany()).toMatchObject([{ contact: '01712-345678' }]);
  });

  it('ignores groups, and explains that it reads only text', async () => {
    const { id } = await connectBot();
    await start(id);
    await deliver(id, update('Hello all', undefined, -5, 'group'));
    expect(await owner.channelEvent.count()).toBe(1);
    await deliver(id, update(undefined));
    await waitFor(2);
    expect(sent().at(-1)).toMatch(/only read text/);
  });

  it('sends again after a limit, but not to someone who blocked the bot', async () => {
    const { id } = await connectBot();
    let refusals = 0;
    refuse = ({ method }) =>
      method === 'sendMessage' && ++refusals === 1
        ? Response.json({ parameters: { retry_after: 0.001 } }, { status: 429 })
        : undefined;
    await deliver(id, update('Hello'));
    await waitFor(2);

    refuse = ({ method }) =>
      method === 'sendMessage' ? Response.json({}, { status: 403 }) : undefined;
    await deliver(id, update('Hello'));
    await vi.waitFor(async () =>
      expect(await owner.channelEvent.count({ where: { status: 'failed' } })).toBe(1),
    );
    expect(sent()).toHaveLength(3);
  });

  it('brings the answer of a person, and then the agent is quiet', async () => {
    const { id } = await connectBot();
    await start(id);
    await say(id, 'Hello');
    const { id: conversation } = await owner.conversation.findFirstOrThrow();
    const reply = (text: string) =>
      call(a, 'post', `/conversations/${conversation}/messages`, { text });
    expect((await reply('This is Rina from the shop.')).status).toBe(201);
    expect(sent().at(-1)).toBe('This is Rina from the shop.');

    const before = sent().length;
    await deliver(id, update('Thanks, Rina'));
    await vi.waitFor(async () =>
      expect(await owner.channelEvent.count({ where: { status: { not: 'done' } } })).toBe(0),
    );
    expect(sent()).toHaveLength(before);
    expect((await owner.conversation.findFirstOrThrow()).status).toBe('needs_human');

    const count = await owner.message.count();
    refuse = ({ method }) =>
      method === 'sendMessage' ? Response.json({}, { status: 403 }) : undefined;
    expect((await reply('Are you there?')).status).toBe(502);
    await call(a, 'delete', `/channels/${id}`);
    expect((await reply('Are you there?')).status).toBe(409);
    // What did not arrive is not shown as sent.
    expect(await owner.message.count()).toBe(count);
  });

  it('continues with work that a stopped server left behind', async () => {
    const { id } = await connectBot();
    const data = { tenantId: a, connectionId: id, externalUserId: '42', text: 'Hello' };
    await owner.channelEvent.create({
      data: {
        ...data,
        externalEventId: 'old',
        status: 'processing',
        lockedAt: new Date(Date.now() - 180_000),
      },
    });
    runner.start();
    await waitFor(1);
  });
});

describe('a Messenger chat', () => {
  const event = (text: string, mid: string, extra = {}) => ({
    object: 'page',
    entry: [
      {
        id: PAGE_ID,
        messaging: [{ sender: { id: '42' }, message: { mid, text, ...extra } }, { read: {} }],
      },
    ],
  });
  const deliverPage = (id: string, body: object, secret = PAGE.appSecret) => {
    const bytes = JSON.stringify(body);
    const signature = createHmac('sha256', secret).update(bytes).digest('hex');
    return request(app)
      .post(`/api/v1/webhooks/messenger/${id}`)
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${signature}`)
      .send(bytes);
  };

  it('answers Meta only when it knows the verify token', async () => {
    const { webhook } = await connectPage();
    const path = new URL(webhook?.url ?? '').pathname;
    const ask = (token?: string) =>
      request(app)
        .get(path)
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '12345' });
    expect((await ask(webhook?.verifyToken)).text).toBe('12345');
    expect((await ask('wrong')).status).toBe(403);
  });

  it('answers a signed message once, and refuses a forged one', async () => {
    const { id } = await connectPage();
    expect((await deliverPage(id, event('Hello', 'm1'), 'other')).status).toBe(403);
    expect((await deliverPage(id, event('Hello', 'm1'))).status).toBe(200);
    expect((await deliverPage(id, event('Hello', 'm1'))).status).toBe(200);
    await deliverPage(id, event('A message of the Page', 'm2', { is_echo: true }));
    await waitFor(1, pageSent);
    await runner.stop();
    expect(pageSent()).toHaveLength(1);
    expect(await owner.conversation.findMany()).toMatchObject([{ channel: 'messenger' }]);
  });

  it('does not take messages for another Page', async () => {
    const { id } = await connectPage();
    const body = event('Hello', 'm1');
    const other = { ...body, entry: body.entry.map((entry) => ({ ...entry, id: '999' })) };
    expect((await deliverPage(id, other)).status).toBe(200);
    expect(await owner.channelEvent.count()).toBe(0);
  });
});
