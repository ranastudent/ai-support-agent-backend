import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Order } from '../generated/prisma/client.js';
import { HttpError } from '../http/errors.js';
import { toDay } from '../lib/dates.js';
import { createDemoOrders } from './demo.js';
import type { OrderChange, OrderInfo } from './schemas.js';

const MAX_ORDERS_SHOWN = 100;

export function createOrderService(database: Database) {
  function list(tenantId: string): Promise<OrderInfo[]> {
    return withTenant(database, tenantId, async (tx) => {
      const orders = await tx.order.findMany({
        orderBy: [{ createdAt: 'desc' }, { number: 'asc' }],
        take: MAX_ORDERS_SHOWN,
      });
      return orders.map(toInfo);
    });
  }

  return {
    list,

    async change(tenantId: string, id: string, change: OrderChange): Promise<void> {
      const { status, expectedOn } = change;
      const data = { status, expectedOn: expectedOn && new Date(expectedOn) };
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.order.updateMany({ where: { id }, data }),
      );
      if (count === 0) throw new HttpError(404, 'order_not_found', 'This order does not exist.');
    },

    /** Orders that already exist stay as they are. */
    async addDemoOrders(tenantId: string): Promise<OrderInfo[]> {
      await withTenant(database, tenantId, (tx) =>
        tx.order.createMany({
          data: createDemoOrders().map((order) => ({ ...order, tenantId })),
          skipDuplicates: true,
        }),
      );
      return list(tenantId);
    },
  };
}

export type OrderService = ReturnType<typeof createOrderService>;

function toInfo(order: Order): OrderInfo {
  const { id, number, customerName, email, phone, address, status, items } = order;
  const { totalTaka, deliveryTaka, expectedOn, createdAt } = order;
  return {
    id,
    number,
    customerName,
    email,
    phone,
    address,
    status,
    items,
    totalTaka,
    deliveryTaka,
    expectedOn: expectedOn && toDay(expectedOn),
    createdAt: createdAt.toISOString(),
  };
}
