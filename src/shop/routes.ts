import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { addCsvRoutes } from '../csv/routes.js';
import { parseBody, readUuid } from '../http/errors.js';
import { shopProblem } from './problems.js';
import { productInputSchema, shopSettingsSchema } from './schemas.js';
import type { ShopService } from './service.js';

export type ShopDependencies = { service: ShopService; accessTokens: AccessTokens };

/** What the owner manages. A customer orders in the chat. */
export function createShopRouter({ service, accessTokens }: ShopDependencies) {
  const router = Router();
  router.use('/shop', requireLogin(accessTokens, 'manager'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/shop', async (_req, res) => {
    res.json(await service.get(getIdentity(res).tenantId));
  });

  router.put('/shop', async (req, res) => {
    const settings = parseBody(shopSettingsSchema, req.body);
    await service.saveSettings(getIdentity(res).tenantId, settings);
    res.status(204).end();
  });

  addCsvRoutes(router, '/shop/products', service);

  router.post('/shop/products', async (req, res) => {
    const input = parseBody(productInputSchema, req.body);
    res.status(201).json(await service.addProduct(getIdentity(res).tenantId, input));
  });

  router.put('/shop/products/:id', async (req, res) => {
    const input = parseBody(productInputSchema, req.body);
    await service.changeProduct(getIdentity(res).tenantId, readId(req.params.id), input);
    res.status(204).end();
  });

  router.delete('/shop/products/:id', async (req, res) => {
    await service.removeProduct(getIdentity(res).tenantId, readId(req.params.id));
    res.status(204).end();
  });

  return router;
}

function readId(value: unknown): string {
  const id = readUuid(value);
  if (!id) throw shopProblem('product_not_found');
  return id;
}
