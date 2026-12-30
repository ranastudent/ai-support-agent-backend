import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Order } from '../generated/prisma/client.js';
import { toDay } from '../lib/dates.js';
import { createDemoOrders } from './demo.js';
import type { OrderInfo } from './schemas.js';

const MAX_ORDERS_SHOWN = 100;

export function createOrderService(database: Database) {
  function list(tenantId: string): Promise<OrderInfo[]> {
    return withTenant(database, tenantId, async (tx) => {
      const orders = await tx.order.findMany({
        orderBy: { number: 'asc' },
        take: MAX_ORDERS_SHOWN,
      });
      return orders.map(toInfo);
    });
  }

  return {
    list,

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
  const { id, number, customerName, email, phone, status, items, totalTaka, expectedOn } = order;
  return {
    id,
    number,
    customerName,
    email,
    phone,
    status,
    items,
    totalTaka,
    expectedOn: expectedOn && toDay(expectedOn),
  };
}
