import type { TenantTransaction } from '../db/tenant.js';
import type { Order } from '../generated/prisma/client.js';
import { HttpError } from '../http/errors.js';
import { readContact, toLatinDigits } from '../lib/contact.js';
import { shopProblem } from './problems.js';
import type { Purchase, Shop } from './schemas.js';
import { readShop } from './service.js';

/** The shop as the agent and the customer see it. Null when there is nothing to say about it. */
export async function readCatalog(tx: TenantTransaction): Promise<Shop | null> {
  const shop = await readShop(tx);
  return shop.products.length > 0 ? shop : null;
}

export const canOrder = (shop: Shop | null): shop is Shop =>
  shop !== null && shop.takesOrders && shop.products.some(({ inStock }) => inStock);

/** What the model may read, and quote. */
export function describeCatalog({ products, ...shop }: Shop): string {
  const { takesOrders, deliveryAreas, freeDeliveryFrom } = shop;
  return [
    ...products.map(
      ({ name, priceTaka, inStock }) => `${name}: ${priceTaka} taka${inStock ? '' : ' (sold out)'}`,
    ),
    ...(takesOrders
      ? [
          ...deliveryAreas.map(({ name, priceTaka }) => `Delivery, ${name}: ${priceTaka} taka`),
          ...(freeDeliveryFrom === null ? [] : [`Free delivery from ${freeDeliveryFrom} taka`]),
          'Payment: cash on delivery',
        ]
      : []),
  ].join('\n');
}

/** Saves an order. Every price comes from the shop, and the customer must have seen the same. */
export async function placeOrder(
  tx: TenantTransaction,
  tenantId: string,
  purchase: Purchase,
): Promise<Order> {
  const phone = readContact(purchase.phone);
  if (phone?.type !== 'phone' || phone.value.length < 10) {
    const fields = { phone: 'Write your full phone number.' };
    throw new HttpError(400, 'invalid_input', fields.phone, { fields });
  }
  const shop = await readShop(tx);
  if (!canOrder(shop)) throw shopProblem('orders_closed');

  const quantities = new Map<string, number>();
  for (const { productId, quantity } of purchase.items) {
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  }
  const lines = [...quantities].map(([id, quantity]) => {
    const product = shop.products.find((candidate) => candidate.id === id && candidate.inStock);
    if (!product) throw shopProblem('order_changed');
    return { ...product, quantity };
  });
  const area = shop.deliveryAreas.find(({ name }) => name === purchase.area);
  if (!area) throw shopProblem('order_changed');

  const goods = lines.reduce((sum, { priceTaka, quantity }) => sum + priceTaka * quantity, 0);
  const isFree = shop.freeDeliveryFrom !== null && goods >= shop.freeDeliveryFrom;
  const deliveryTaka = isFree ? 0 : area.priceTaka;
  const totalTaka = goods + deliveryTaka;
  if (totalTaka !== purchase.totalTaka) throw shopProblem('order_changed');

  // Two orders at the same moment wait here for each other, so each gets its own number.
  const { nextOrder } = await tx.shopSettings.update({
    where: { tenantId },
    data: { nextOrder: { increment: 1 } },
  });
  return tx.order.create({
    data: {
      tenantId,
      number: `W-${nextOrder - 1}`,
      customerName: purchase.name,
      phone: toLatinDigits(purchase.phone),
      address: `${purchase.address} (${area.name})`,
      status: 'new',
      items: lines.map(({ name, quantity }) => `${quantity} x ${name}`).join(', '),
      totalTaka,
      deliveryTaka,
    },
  });
}
