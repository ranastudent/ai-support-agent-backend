import { HttpError } from '../http/errors.js';

export const MAX_PRODUCTS = 100;

const PROBLEMS = {
  product_not_found: [404, 'This product does not exist.'],
  product_exists: [409, 'You already have a product with this name.'],
  product_limit: [409, `You can have ${MAX_PRODUCTS} products. Delete one first.`],
  orders_closed: [409, 'This shop takes no orders in the chat at the moment.'],
  order_changed: [
    409,
    'A product or a price has changed in the meantime. Look at your order again before you send it.',
  ],
} as const satisfies Record<string, readonly [number, string]>;

export function shopProblem(code: keyof typeof PROBLEMS): HttpError {
  const [status, message] = PROBLEMS[code];
  return new HttpError(status, code, message);
}
