import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { parseBody } from '../http/errors.js';
import { reportQuerySchema } from './schemas.js';
import type { ReportService } from './service.js';

export type ReportDependencies = { service: ReportService; accessTokens: AccessTokens };

export function createReportRouter({ service, accessTokens }: ReportDependencies) {
  const router = Router();
  router.get('/report', requireLogin(accessTokens, 'manager'), async (req, res) => {
    const { timeZone } = parseBody(reportQuerySchema, req.query);
    const report = await service.get(getIdentity(res).tenantId, timeZone);
    res.set('Cache-Control', 'no-store').json(report);
  });
  return router;
}
