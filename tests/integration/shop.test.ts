import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeAnswers, createFakeEmbeddings } from '../../src/ai/fake.js';
import { createAgent } from '../../src/chat/agent.js';
import type { MessageInfo } from '../../src/chat/schemas.js';
import { createSearch } from '../../src/chat/search.js';
import { createChatService } from '../../src/chat/service.js';
import type { ChatIdentity } from '../../src/chat/tokens.js';
import { createDatabase } from '../../src/db/client.js';
import { createLogger } from '../../src/lib/logger.js';
import type { OrderInfo } from '../../src/orders/schemas.js';
import { createOrderService } from '../../src/orders/service.js';
import type { Product, Shop } from '../../src/shop/schemas.js';
import { createShopService } from '../../src/shop/service.js';
import { accessTokens, buildApp, chatTokens } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const logger = createLogger({ level: 'silent' });
const search = createSearch(database, createFakeEmbeddings());
let notified: { title: string; text: string }[] = [];
let delivered: string[] = [];
const build = () =>
  buildApp({
    shop: createShopService(database),
    orders: createOrderService(database),
    chat: {
      service: createChatService({
        database,
        agent: createAgent(search, [createFakeAnswers()], logger),
        listen: null,
        dailyAnswerLimit: 1000,
        notify: (_tenantId, notice) => notified.push(notice),
        deliver: (_tenantId, _connectionId, _externalUserId, text) => {
          delivered.push(text);
          return Promise.resolve();
        },
      }),
      tokens: chatTokens,
    },
  });
let app = build();
let a: string;
let b: string;
let tea: Product;
let mug: Product;
let chat: ChatIdentity;

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const send = (method: Method, path: string, token: string, body?: object) => {
  const pending = request(app)[method](`/api/v1${path}`);
  return pending.set('Authorization', `Bearer ${token}`).send(body);
};
const call = async (method: Method, path: string, body?: object, tenantId = a) =>
  send(method, path, await accessTokens.sign({ userId: crypto.randomUUID(), tenantId }), body);
const customer = async (method: Method, path: string, body?: object, identity = chat) =>
  send(method, `/chat${path}`, await chatTokens.sign(identity), body);
const settings = {
  takesOrders: true,
  deliveryAreas: [
    { name: 'Dhaka', priceTaka: 60 },
    { name: 'Outside Dhaka', priceTaka: 120 },
  ],
  freeDeliveryFrom: 2000,
};
const purchase = (change: object = {}) => ({
  items: [{ productId: tea.id, quantity: 2 }],
  area: 'Dhaka',
  name: 'Mita Rahman',
  phone: '০১০০০০০২০০১',
  address: 'House 1, Road 2, Mirpur',
  totalTaka: 760,
  ...change,
});
const orders = async (tenantId = a) =>
  ((await call('get', '/orders', undefined, tenantId)).body as { orders: OrderInfo[] }).orders;

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'Shop A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'Shop B', slug: crypto.randomUUID() } })).id;
});
beforeEach(async () => {
  const ours = { where: { tenantId: { in: [a, b] } } };
  await owner.conversation.deleteMany(ours);
  await owner.order.deleteMany(ours);
  await owner.product.deleteMany(ours);
  await owner.shopSettings.deleteMany(ours);
  app = build();
  notified = [];
  delivered = [];
  chat = { tenantId: a, conversationId: crypto.randomUUID() };
  tea = (await call('post', '/shop/products', { name: 'Green tea', priceTaka: 350 }))
    .body as Product;
  mug = (await call('post', '/shop/products', { name: 'Clay mug', priceTaka: 500 }))
    .body as Product;
  await call('put', '/shop', settings);
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

describe('the shop of the owner', () => {
  it('keeps products and delivery', async () => {
    expect((await call('get', '/shop')).body).toEqual({ ...settings, products: [mug, tea] });

    const change = { name: 'Green tea', priceTaka: 380, inStock: false };
    expect((await call('put', `/shop/products/${tea.id}`, change)).status).toBe(204);
    expect((await call('delete', `/shop/products/${mug.id}`)).status).toBe(204);
    const shop = (await call('get', '/shop')).body as Shop;
    expect(shop.products).toEqual([{ id: tea.id, ...change }]);
  });

  it('refuses two products with one name, and orders without a delivery area', async () => {
    const twice = await call('post', '/shop/products', { name: ' Green  tea ', priceTaka: 1 });
    expect(twice.status).toBe(409);
    expect((await call('put', `/shop/products/${mug.id}`, tea)).status).toBe(409);
    const nowhere = await call('put', '/shop', { ...settings, deliveryAreas: [] });
    expect(nowhere.body).toMatchObject({ error: { fields: { deliveryAreas: /./ } } });
    expect((await call('post', '/shop/products', { name: 'x', priceTaka: -1 })).status).toBe(400);
  });

  it('is never seen or changed by another business', async () => {
    expect((await call('get', '/shop', undefined, b)).body).toMatchObject({ products: [] });
    expect((await call('put', `/shop/products/${tea.id}`, tea, b)).status).toBe(404);
    expect((await call('delete', `/shop/products/${tea.id}`, undefined, b)).status).toBe(404);
    const other = { tenantId: b, conversationId: crypto.randomUUID() };
    expect((await customer('post', '/purchase', purchase(), other)).status).toBe(409);
    expect((await call('get', '/shop')).body).toMatchObject({ products: [mug, tea] });
  });
});

describe('an order in the chat', () => {
  it('opens the form with the product that the customer named', async () => {
    const sent = await customer('post', '/messages', { text: 'I want to buy 2 green tea' });
    const { form } = (sent.body as { message: MessageInfo }).message;
    expect(form?.type).toBe('purchase');
    expect(JSON.parse(form?.value ?? '')).toEqual([{ productId: tea.id, quantity: 2 }]);
  });

  it('is saved, confirmed and reported to the owner', async () => {
    const sent = await customer('post', '/purchase', purchase());
    expect(sent.status).toBe(201);
    const { message } = sent.body as { message: MessageInfo };
    expect(message.text).toMatch(/W-1001: 2 x Green tea.*760 taka/);

    const [order] = await orders();
    expect(order).toMatchObject({
      number: 'W-1001',
      status: 'new',
      email: null,
      phone: '01000002001',
      address: 'House 1, Road 2, Mirpur (Dhaka)',
      totalTaka: 760,
      deliveryTaka: 60,
    });
    expect(notified).toMatchObject([{ title: 'New order W-1001' }]);
    // The personal details are in the order, and nowhere in the conversation.
    const messages = await owner.message.findMany({ where: { tenantId: a } });
    expect(JSON.stringify(messages)).not.toMatch(/Mita|0200|Mirpur/);
    expect(JSON.stringify(notified)).not.toMatch(/Mita|0200|Mirpur/);
  });

  it('gets its own number, also when two arrive together', async () => {
    const both = await Promise.all([
      customer('post', '/purchase', purchase()),
      customer('post', '/purchase', purchase(), { ...chat, conversationId: crypto.randomUUID() }),
    ]);
    expect(both.map(({ status }) => status)).toEqual([201, 201]);
    expect((await orders()).map(({ number }) => number).sort()).toEqual(['W-1001', 'W-1002']);
  });

  it('takes no price from the customer', async () => {
    const cheap = await customer('post', '/purchase', purchase({ totalTaka: 1 }));
    expect(cheap.body).toMatchObject({ error: { code: 'order_changed' } });
    await call('put', `/shop/products/${tea.id}`, { ...tea, inStock: false });
    expect((await customer('post', '/purchase', purchase())).status).toBe(409);
    expect(await orders()).toEqual([]);
  });

  it('has free delivery from the amount of the shop', async () => {
    const items = [
      { productId: mug.id, quantity: 3 },
      { productId: mug.id, quantity: 1 },
    ];
    const sent = await customer('post', '/purchase', purchase({ items, totalTaka: 2000 }));
    expect(sent.status).toBe(201);
    expect((await orders())[0]).toMatchObject({ deliveryTaka: 0, items: '4 x Clay mug' });
  });

  it('needs a real phone number and an address', async () => {
    const short = await customer('post', '/purchase', purchase({ phone: '12345' }));
    expect(short.body).toMatchObject({ error: { fields: { phone: /./ } } });
    const nowhere = await customer('post', '/purchase', purchase({ address: 'x' }));
    expect(nowhere.body).toMatchObject({ error: { fields: { address: /./ } } });
  });

  it('is not possible while the shop takes no orders', async () => {
    await call('put', '/shop', { ...settings, takesOrders: false });
    expect((await customer('get', '/shop')).status).toBe(409);
    expect((await customer('post', '/purchase', purchase())).status).toBe(409);
    const sent = await customer('post', '/messages', { text: 'I want to buy 2 green tea' });
    expect((sent.body as { message: MessageInfo }).message.form?.type).not.toBe('purchase');
  });

  it('is limited, because each one costs the shop a phone call', async () => {
    // A mistake in the form does not count.
    await customer('post', '/purchase', purchase({ phone: '12345' }));
    const statuses = [];
    for (let index = 0; index < 6; index++) {
      statuses.push((await customer('post', '/purchase', purchase())).status);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it('is also confirmed in the messenger of the customer', async () => {
    const connection = await owner.channelConnection.create({
      data: {
        tenantId: a,
        channel: 'telegram',
        externalId: crypto.randomUUID(),
        name: 'shop_a_bot',
        encryptedSecret: 'not used',
      },
    });
    await owner.conversation.create({
      data: {
        id: chat.conversationId,
        tenantId: a,
        channel: 'telegram',
        connectionId: connection.id,
        externalUserId: '55',
      },
    });
    expect((await customer('post', '/purchase', purchase())).status).toBe(201);
    expect(delivered).toEqual([expect.stringMatching(/W-1001/)]);
  });

  it('is moved on by the owner only', async () => {
    await customer('post', '/purchase', purchase());
    const [order] = await orders();
    const path = `/orders/${order?.id}`;
    const change = { status: 'shipped', expectedOn: '2027-01-05' };
    expect((await call('patch', path, change, b)).status).toBe(404);
    expect((await call('patch', path, change)).status).toBe(204);
    expect((await call('patch', path, { status: 'delivered' })).status).toBe(204);
    expect((await orders())[0]).toMatchObject({ status: 'delivered', expectedOn: '2027-01-05' });
    expect((await call('patch', path, {})).status).toBe(400);
    expect((await call('patch', path, { status: 'lost' })).status).toBe(400);
  });
});
