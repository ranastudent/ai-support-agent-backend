import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { parseBody } from '../http/errors.js';
import { changeWidgetSchema } from './schemas.js';
import type { WidgetService } from './service.js';

export type WidgetDependencies = { service: WidgetService; accessTokens: AccessTokens };

/** The settings in the dashboard. The chat itself is in `src/chat`. */
export function createWidgetRouter({ service, accessTokens }: WidgetDependencies) {
  const router = Router();
  router.use('/widget-settings', requireLogin(accessTokens, 'manager'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/widget-settings', async (_req, res) => {
    res.json(await service.getSettings(getIdentity(res).tenantId));
  });

  router.put('/widget-settings', async (req, res) => {
    const change = parseBody(changeWidgetSchema, req.body);
    res.json(await service.changeSettings(getIdentity(res).tenantId, change));
  });

  return router;
}
