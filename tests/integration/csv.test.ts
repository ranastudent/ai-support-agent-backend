import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ImportResult } from '../../src/csv/schemas.js';
import { createDatabase } from '../../src/db/client.js';
import type { OrderInfo } from '../../src/orders/schemas.js';
import { createOrderService } from '../../src/orders/service.js';
import type { Shop } from '../../src/shop/schemas.js';
import { createShopService } from '../../src/shop/service.js';
import { accessTokens, buildApp } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const app = buildApp({ orders: createOrderService(database), shop: createShopService(database) });
let a: string;
let b: string;

const login = async (tenantId: string) =>
  `Bearer ${await accessTokens.sign({ userId: crypto.randomUUID(), tenantId })}`;
const get = async (path: string, tenantId = a) =>
  request(app)
    .get(`/api/v1${path}`)
    .set('Authorization', await login(tenantId));
const upload = async (path: string, text: string, tenantId = a) => {
  const response = await request(app)
    .post(`/api/v1${path}`)
    .set('Authorization', await login(tenantId))
    .set('Content-Type', 'application/octet-stream')
    .send(Buffer.from(text));
  return { status: response.status, result: response.body as ImportResult };
};
const orders = async (tenantId = a, search = '') =>
  (
    (await get(`/orders?search=${encodeURIComponent(search)}`, tenantId)).body as {
      orders: OrderInfo[];
    }
  ).orders;
const products = async () => ((await get('/shop')).body as Shop).products;

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'Shop A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'Shop B', slug: crypto.randomUUID() } })).id;
});
beforeEach(async () => {
  const mine = { where: { tenantId: { in: [a, b] } } };
  await Promise.all([owner.order.deleteMany(mine), owner.product.deleteMany(mine)]);
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

describe('products from a CSV file', () => {
  const file =
    'Product,Price,Stock\nGreen tea,"৳1,250",12\nClay cup,80,no\nHoney,cheap,yes\nClay cup,90,yes\n';

  it('are only checked at first, and saved after that', async () => {
    const check = await upload('/shop/products/csv?check=true', file);
    expect(check.result).toMatchObject({
      added: 2,
      changed: 0,
      leftOut: 2,
      problems: [
        { line: 4, message: 'Write the amount in whole taka.' },
        { line: 5, message: '"Clay cup" is already in line 3.' },
      ],
      sample: [{ Name: 'Green tea', Price: '1250 taka', 'In stock': 'yes' }, { Name: 'Clay cup' }],
    });
    expect(await products()).toEqual([]);

    expect((await upload('/shop/products/csv', file)).result.added).toBe(2);
    expect(await products()).toMatchObject([
      { name: 'Clay cup', priceTaka: 80, inStock: false },
      { name: 'Green tea', priceTaka: 1250, inStock: true },
    ]);
  });

  it('change the price, and leave the stock alone when the file does not say it', async () => {
    await upload('/shop/products/csv', file);
    const { result } = await upload(
      '/shop/products/csv',
      'Name,Price\nClay cup,85\nGreen tea,1250',
    );
    expect(result).toMatchObject({ added: 0, changed: 1, same: 1 });
    expect((await products())[0]).toMatchObject({ priceTaka: 85, inStock: false });
  });

  it('stop at the limit of products', async () => {
    const lines = Array.from({ length: 101 }, (_, index) => `Product ${index},10`);
    const { result } = await upload('/shop/products/csv', ['Name,Price', ...lines].join('\n'));
    expect(result).toMatchObject({ added: 100, leftOut: 1 });
  });

  it('are the same after a download and an upload', async () => {
    await upload('/shop/products/csv', file);
    const download = await get('/shop/products/csv');
    expect(download.headers['content-disposition']).toContain('products.csv');
    expect((await upload('/shop/products/csv', download.text)).result).toMatchObject({
      added: 0,
      changed: 0,
      same: 2,
      leftOut: 0,
    });
  });
});

describe('orders from a CSV file', () => {
  const file = [
    'Order No,Customer,Mobile,Items,Total,Status,Delivery date',
    'dt 501,Rahim,1712345678,2 x tea,"1,240",on the way,05/01/2027',
    '502,করিমা,+880 1812-345678,1 x cup,80,,',
    '503,Nobody,,1 x cup,80,,',
    '504,Selim,01912345678,1 x cup,80,lost,',
    '505,Selim,1.71235E+09,1 x cup,80,,',
  ].join('\n');

  it('are added, and rows with a problem are left out', async () => {
    const { result } = await upload('/orders/csv', file);
    expect(result).toMatchObject({ added: 2, leftOut: 3 });
    expect(result.problems.map(({ line, message }) => `${line} ${message}`)).toEqual([
      '4 A new order needs a phone number.',
      '5 The status must be new, processing, shipped, delivered or cancelled.',
      '6 This phone number is wrong. In a spreadsheet, format the column as text.',
    ]);
    expect(await orders(a, '0171234')).toMatchObject([
      {
        number: 'DT-501',
        phone: '01712345678',
        totalTaka: 1240,
        status: 'shipped',
        expectedOn: '2027-01-05',
      },
    ]);
    expect(await orders(a, 'করি')).toMatchObject([{ number: '502', status: 'processing' }]);
    expect(await orders(b)).toEqual([]);
  });

  it('change only what the file says', async () => {
    await upload('/orders/csv', file);
    const change = await upload('/orders/csv', 'number,status\nDT-501,delivered\n502,\n999,new');
    expect(change.result).toMatchObject({ added: 0, changed: 1, same: 1, leftOut: 1 });
    expect(await orders(a, 'DT-501')).toMatchObject([
      { customerName: 'Rahim', status: 'delivered', totalTaka: 1240, expectedOn: '2027-01-05' },
    ]);
  });

  it('never touch the order of another business with the same number', async () => {
    await upload('/orders/csv', file);
    await upload('/orders/csv', file, b);
    await upload('/orders/csv', 'number,status\nDT-501,cancelled', b);
    expect(await orders(a, 'DT-501')).toMatchObject([{ status: 'shipped' }]);
    expect(await orders(b, 'DT-501')).toMatchObject([{ status: 'cancelled' }]);
  });

  it('are the same after a download and an upload, also two thousand', async () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `N-${i},Rahim,01712345678,1 x cup,80`);
    const many = ['number,customer,phone,items,total', ...lines].join('\n');
    expect((await upload('/orders/csv', many)).result.added).toBe(2000);
    expect((await upload('/orders/csv', many.replaceAll(',80', ',90'))).result.changed).toBe(2000);
    const { text } = await get('/orders/csv');
    expect((await upload('/orders/csv', text)).result).toMatchObject({ same: 2000, leftOut: 0 });
    expect(await orders()).toHaveLength(100);
  });

  it('are refused as a whole when the file is no table of orders', async () => {
    expect((await upload('/orders/csv', 'Name,Price\nTea,90')).status).toBe(422);
    expect((await upload('/orders/csv', '')).status).toBe(422);
  });
});
