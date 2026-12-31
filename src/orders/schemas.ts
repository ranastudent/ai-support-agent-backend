import { z } from 'zod';

const status = z.enum(['new', 'processing', 'shipped', 'delivered', 'cancelled']);

export const orderSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  customerName: z.string(),
  email: z.string().nullable(),
  phone: z.string(),
  address: z.string().nullable(),
  status,
  items: z.string(),
  totalTaka: z.number().int().describe('With the delivery'),
  deliveryTaka: z.number().int().nullable(),
  expectedOn: z.iso.date().nullable(),
  createdAt: z.iso.datetime(),
});

export const orderListSchema = z.object({ orders: z.array(orderSchema) });

export const listOrdersSchema = z.object({ search: z.string().trim().max(60).optional() });

export const changeOrderSchema = z
  .object({ status, expectedOn: z.iso.date('Choose a day.').nullable() })
  .partial()
  .refine((change) => Object.keys(change).length > 0, 'Nothing to change.');

export type OrderChange = z.output<typeof changeOrderSchema>;
export type OrderInfo = z.output<typeof orderSchema>;
