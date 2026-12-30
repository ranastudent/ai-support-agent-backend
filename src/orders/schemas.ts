import { z } from 'zod';

export const orderSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  customerName: z.string(),
  email: z.string(),
  phone: z.string(),
  status: z.enum(['processing', 'shipped', 'delivered', 'cancelled']),
  items: z.string(),
  totalTaka: z.number().int(),
  expectedOn: z.iso.date().nullable(),
});

export const orderListSchema = z.object({ orders: z.array(orderSchema) });

export type OrderInfo = z.output<typeof orderSchema>;
