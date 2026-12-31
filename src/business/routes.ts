import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { HttpError, parseBody } from '../http/errors.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import { deleteBusinessSchema } from './schemas.js';
import type { BusinessService } from './service.js';

export type BusinessDependencies = { service: BusinessService; accessTokens: AccessTokens };

/** What the owner can do with the data of the whole business. */
export function createBusinessRouter({ service, accessTokens }: BusinessDependencies) {
  const router = Router();
  const exports = createRateLimiter({ limit: 5, windowMs: 60 * 60_000 });
  /** Stops someone at an open computer from guessing the password. */
  const deletions = createRateLimiter({ limit: 10, windowMs: 15 * 60_000 });
  router.use('/business', requireLogin(accessTokens, 'owner'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/business/export', async (_req, res) => {
    const { tenantId } = getIdentity(res);
    enforceLimit(exports, tenantId);
    const parts = service.export(tenantId);
    // The first part comes before the headers, so that a failure is still a normal error.
    const first = await parts.next();
    res.type('application/json').attachment('my-business.json');
    res.write(first.value);
    await pipeline(Readable.from(parts), res);
  });

  router.delete('/business', async (req, res) => {
    const input = parseBody(deleteBusinessSchema, req.body);
    const identity = getIdentity(res);
    enforceLimit(deletions, identity.userId);
    switch (await service.delete(identity, input)) {
      case 'deleted':
        return res.status(204).end();
      case 'no_account':
        throw new HttpError(401, 'not_logged_in', 'Please log in.');
      case 'wrong_name':
        throw wrongField('businessName', 'This is not the name of your business.');
      case 'wrong_password':
        throw wrongField('password', 'The password is not correct.');
    }
  });

  return router;
}

const wrongField = (field: string, message: string) =>
  new HttpError(400, 'invalid_input', message, { fields: { [field]: message } });
