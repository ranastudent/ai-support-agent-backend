import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import type { UsageService } from './service.js';

export type UsageDependencies = { service: UsageService; accessTokens: AccessTokens };

export function createUsageRouter({ service, accessTokens }: UsageDependencies) {
  const router = Router();
  router.get('/usage', requireLogin(accessTokens, 'manager'), async (_req, res) => {
    res.set('Cache-Control', 'no-store').json(await service.get(getIdentity(res).tenantId));
  });
  return router;
}
