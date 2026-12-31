import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { parseBody } from '../http/errors.js';
import { subscribeSchema, unsubscribeSchema } from './schemas.js';
import type { NotificationService } from './service.js';

export type NotificationDependencies = {
  service: NotificationService;
  accessTokens: AccessTokens;
};

/** Lets each browser of an owner turn its notifications on and off. */
export function createNotificationRouter({ service, accessTokens }: NotificationDependencies) {
  const router = Router();
  router.use('/notifications', requireLogin(accessTokens, 'staff'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/notifications', (_req, res) => {
    res.json({ publicKey: service.publicKey });
  });

  router.post('/notifications', async (req, res) => {
    await service.subscribe(getIdentity(res), parseBody(subscribeSchema, req.body));
    res.status(204).end();
  });

  router.delete('/notifications', async (req, res) => {
    const { endpoint } = parseBody(unsubscribeSchema, req.body);
    await service.unsubscribe(getIdentity(res).tenantId, endpoint);
    res.status(204).end();
  });

  return router;
}
