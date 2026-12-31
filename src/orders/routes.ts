import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { HttpError, parseBody, readUuid } from '../http/errors.js';
import { changeOrderSchema } from './schemas.js';
import type { OrderService } from './service.js';

export type OrderDependencies = { service: OrderService; accessTokens: AccessTokens };

/** What the owner sees. A customer checks an order in the chat. */
export function createOrderRouter({ service, accessTokens }: OrderDependencies) {
  const router = Router();
  router.use('/orders', requireLogin(accessTokens), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/orders', async (_req, res) => {
    res.json({ orders: await service.list(getIdentity(res).tenantId) });
  });

  router.post('/orders/demo', async (_req, res) => {
    res.status(201).json({ orders: await service.addDemoOrders(getIdentity(res).tenantId) });
  });

  router.patch('/orders/:id', async (req, res) => {
    const change = parseBody(changeOrderSchema, req.body);
    const id = readUuid(req.params.id);
    if (!id) throw new HttpError(404, 'order_not_found', 'This order does not exist.');
    await service.change(getIdentity(res).tenantId, id, change);
    res.status(204).end();
  });

  return router;
}
