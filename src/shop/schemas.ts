import { z } from 'zod';
import { readContact, toLatinDigits } from '../lib/contact.js';

const oneLine = (max: number, empty: string) =>
  z
    .string({ error: empty })
    .transform((text) => text.normalize('NFC').replaceAll('\0', '').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, empty).max(max, `Use ${max} characters at most.`));
const taka = z
  .int('Write the amount in whole taka.')
  .min(0, 'Write the amount in whole taka.')
  .max(10_000_000, 'This amount is too high.');

export const productInputSchema = z.object({
  name: oneLine(100, 'Write the name of the product.'),
  priceTaka: taka,
  inStock: z.boolean().default(true),
});

export const productSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  priceTaka: z.number().int(),
  inStock: z.boolean(),
});

export const deliveryAreaSchema = z.object({
  name: oneLine(60, 'Write the name of the area.'),
  priceTaka: taka,
});

const settingsShape = {
  takesOrders: z.boolean().describe('Customers can order in the chat, and pay in cash'),
  deliveryAreas: z.array(deliveryAreaSchema).max(5, 'Use 5 areas at most.'),
  freeDeliveryFrom: taka.nullable().describe('Delivery is free from this amount'),
};

export const shopSettingsSchema = z
  .object(settingsShape)
  .refine(({ takesOrders, deliveryAreas }) => !takesOrders || deliveryAreas.length > 0, {
    path: ['deliveryAreas'],
    message: 'Add where you deliver, and what it costs.',
  })
  .refine(
    ({ deliveryAreas }) =>
      new Set(deliveryAreas.map(({ name }) => name)).size === deliveryAreas.length,
    { path: ['deliveryAreas'], message: 'Every area needs its own name.' },
  );

export const shopSchema = z.object({
  takesOrders: z.boolean(),
  deliveryAreas: z.array(z.object({ name: z.string(), priceTaka: z.number().int() })),
  freeDeliveryFrom: z.number().int().nullable(),
  products: z.array(productSchema),
});

const MAX_QUANTITY = 50;

/** What a customer sends. The price is only compared, and never taken from here. */
export const purchaseSchema = z.object({
  items: z
    .array(z.object({ productId: z.uuid(), quantity: z.int().min(1).max(MAX_QUANTITY) }))
    .min(1, 'Choose a product.')
    .max(30),
  area: z.string({ error: 'Choose where you live.' }).min(1, 'Choose where you live.'),
  name: oneLine(100, 'Write your name.'),
  phone: oneLine(30, 'Write your phone number.')
    .refine((text) => {
      const contact = readContact(text);
      return contact?.type === 'phone' && contact.value.length >= 10;
    }, 'Write your full phone number.')
    .transform(toLatinDigits),
  address: oneLine(300, 'Write your address.').refine(
    (text) => text.length >= 8,
    'Write your full address.',
  ),
  totalTaka: z.int().describe('The total that the customer saw'),
});

export type Product = z.output<typeof productSchema>;
export type ProductInput = z.output<typeof productInputSchema>;
export type ShopSettings = z.output<typeof shopSettingsSchema>;
export type Shop = z.output<typeof shopSchema>;
export type Purchase = z.output<typeof purchaseSchema>;
