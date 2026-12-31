import { z } from 'zod';
import { readDay, readPhone, readTaka, readWord } from '../csv/cells.js';
import { checkRows, sumUp } from '../csv/import.js';
import type { ImportResult } from '../csv/schemas.js';
import { readTable, writeTable, type Columns, type Row } from '../csv/table.js';
import type { TenantTransaction } from '../db/tenant.js';
import type { Order, OrderStatus } from '../generated/prisma/client.js';
import { readContact } from '../lib/contact.js';
import { toDay } from '../lib/dates.js';
import { toOrderNumber } from './describe.js';

const COLUMNS = {
  number: [
    'Order number',
    'order',
    'order no',
    'order id',
    'number',
    'invoice',
    'invoice no',
    'অর্ডার নম্বর',
    'অর্ডার',
  ],
  customerName: ['Customer', 'customer name', 'name', 'buyer', 'নাম', 'কাস্টমার', 'ক্রেতা'],
  phone: [
    'Phone',
    'phone number',
    'mobile',
    'mobile number',
    'contact',
    'ফোন',
    'ফোন নম্বর',
    'মোবাইল',
  ],
  email: ['Email', 'e-mail', 'email address', 'ইমেইল'],
  address: ['Address', 'delivery address', 'shipping address', 'ঠিকানা'],
  items: ['Items', 'item', 'products', 'product', 'পণ্য'],
  totalTaka: ['Total', 'total taka', 'amount', 'total amount', 'price', 'মোট', 'টাকা'],
  deliveryTaka: [
    'Delivery charge',
    'delivery taka',
    'delivery',
    'delivery fee',
    'shipping',
    'ডেলিভারি চার্জ',
  ],
  status: ['Status', 'state', 'order status', 'অবস্থা', 'স্ট্যাটাস'],
  expectedOn: ['Expected on', 'expected', 'expected delivery', 'delivery date', 'ডেলিভারির তারিখ'],
} as const satisfies Columns<string>;

const STATUS_WORDS: [OrderStatus, string[]][] = [
  ['new', ['new', 'pending', 'received', 'নতুন']],
  ['processing', ['processing', 'confirmed', 'being prepared', 'packed', 'প্রস্তুত হচ্ছে', 'কনফার্ম']],
  ['shipped', ['shipped', 'on the way', 'sent', 'in transit', 'পথে আছে', 'পাঠানো হয়েছে']],
  ['delivered', ['delivered', 'completed', 'complete', 'done', 'পৌঁছে গেছে', 'ডেলিভার্ড']],
  ['cancelled', ['cancelled', 'canceled', 'returned', 'বাতিল']],
].map(([status, words]) => [
  status as OrderStatus,
  (words as string[]).map((word) => word.normalize('NFC')),
]);

const text = (max: number) => z.string().max(max, `Use ${max} characters at most.`);
const taka = (what: string) =>
  z
    .int(`"${what}" must be an amount in whole taka.`)
    .min(0)
    .max(10_000_000, `"${what}" is too high.`);

const fieldsSchema = z.object({
  customerName: text(100),
  email: z.email('This email address is wrong.').max(254).toLowerCase(),
  phone: text(30).refine(
    (phone) => readContact(phone)?.type === 'phone',
    'This phone number is wrong. In a spreadsheet, format the column as text.',
  ),
  address: text(300),
  status: z.enum(
    ['new', 'processing', 'shipped', 'delivered', 'cancelled'],
    'The status must be new, processing, shipped, delivered or cancelled.',
  ),
  items: text(500),
  totalTaka: taka('Total'),
  deliveryTaka: taka('Delivery charge'),
  expectedOn: z.iso.date('Write the day like 2027-01-31 or 31/01/2027.'),
});
type Fields = z.output<typeof fieldsSchema>;
/** An empty cell says nothing, so it changes nothing. */
type Change = { number: string } & Partial<Fields>;

const NEEDED = {
  customerName: 'the name of the customer',
  phone: 'a phone number',
  items: 'the items',
  totalTaka: 'the total',
} as const;

export const writeOrders = (orders: Order[]): string =>
  writeTable(
    COLUMNS,
    orders.map((order) => ({ ...order, expectedOn: order.expectedOn && toDay(order.expectedOn) })),
  );

/** Adds new orders, and changes those with a known number. */
export async function importOrders(
  tx: TenantTransaction,
  tenantId: string,
  bytes: Buffer,
  onlyCheck: boolean,
): Promise<ImportResult> {
  const table = readTable(bytes, COLUMNS, ['number']);
  const numbers = table.rows.map(({ cells }) => toOrderNumber(cells.number ?? ''));
  const rows = await tx.order.findMany({ where: { number: { in: numbers } } });
  const known = new Map(rows.map((order) => [order.number, order]));

  const checked = checkRows(
    table,
    (cells) => {
      const result = readChange(cells);
      if ('problem' in result || known.has(result.good.number)) return result;
      const missing = Object.entries(NEEDED).find(
        ([key]) => result.good[key as keyof typeof NEEDED] === undefined,
      );
      return missing ? { problem: `A new order needs ${missing[1]}.` } : result;
    },
    ({ number }) => number,
  );

  const good = checked.flatMap((row) => ('good' in row ? [row.good] : []));
  const added = good.filter(({ number }) => !known.has(number));
  const changed = good.flatMap((change) => {
    const now = known.get(change.number);
    return now && differs(now, change) ? [{ now, change }] : [];
  });
  if (!onlyCheck) {
    await tx.order.createMany({
      data: added.map(({ expectedOn, status = 'processing', ...order }) => ({
        ...(order as Change & Required<Pick<Fields, keyof typeof NEEDED>>),
        status,
        expectedOn: expectedOn ? new Date(expectedOn) : null,
        tenantId,
      })),
    });
    if (changed.length > 0) await saveChanges(tx, changed);
  }
  return sumUp(
    checked,
    {
      added: added.length,
      changed: changed.length,
      same: good.length - added.length - changed.length,
    },
    table.ignoredColumns,
    (change) => show(change, known.get(change.number)),
  );
}

function readChange(
  cells: Row<keyof typeof COLUMNS>['cells'],
): { good: Change } | { problem: string } {
  const number = toOrderNumber(cells.number ?? '');
  if (number === '') return { problem: 'The order number is missing.' };
  if (number.length > 40) return { problem: 'This order number is too long.' };
  const { phone, totalTaka, deliveryTaka, status, expectedOn } = cells;
  const values = {
    ...cells,
    phone: phone && readPhone(phone),
    totalTaka: totalTaka && readTaka(totalTaka),
    deliveryTaka: deliveryTaka && readTaka(deliveryTaka),
    status: status && (readWord(status, STATUS_WORDS) ?? status),
    expectedOn: expectedOn && (readDay(expectedOn) ?? expectedOn),
  };
  const filled = Object.entries(values).filter(([, value]) => value !== '' && value !== undefined);
  const result = fieldsSchema.partial().safeParse(Object.fromEntries(filled));
  if (!result.success) return { problem: result.error.issues[0]?.message ?? 'Wrong row.' };
  return { good: { number, ...result.data } };
}

const keys = Object.keys(fieldsSchema.shape) as (keyof Fields)[];
const valueOf = (order: Order, key: keyof Fields) =>
  key === 'expectedOn' ? order.expectedOn && toDay(order.expectedOn) : order[key];

const differs = (now: Order, change: Change) =>
  keys.some((key) => change[key] !== undefined && change[key] !== valueOf(now, key));

/** One statement, because a file can change two thousand orders. */
async function saveChanges(tx: TenantTransaction, changes: { now: Order; change: Change }[]) {
  const rows = changes.map(({ now, change }) => ({
    id: now.id,
    ...Object.fromEntries(keys.map((key) => [key, change[key] ?? valueOf(now, key)])),
  }));
  await tx.$executeRaw`
    UPDATE orders AS o SET customer_name = n."customerName", email = n.email, phone = n.phone,
      address = n.address, status = n.status::order_status, items = n.items,
      total_taka = n."totalTaka", delivery_taka = n."deliveryTaka", expected_on = n."expectedOn"
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS n(
      id uuid, "customerName" text, email text, phone text, address text, status text, items text,
      "totalTaka" int, "deliveryTaka" int, "expectedOn" date)
    WHERE o.id = n.id`;
}

function show(change: Change, now: Order | undefined): Record<string, string> {
  const get = (key: keyof Fields) => String(change[key] ?? (now && valueOf(now, key)) ?? '');
  return {
    'Order number': change.number,
    Customer: get('customerName'),
    Phone: get('phone'),
    Items: get('items'),
    Total: get('totalTaka'),
    Status: get('status') || 'processing',
    'Expected on': get('expectedOn'),
  };
}
