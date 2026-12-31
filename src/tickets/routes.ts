import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { HttpError, parseBody, readUuid } from '../http/errors.js';
import { changeTicketSchema, listTicketsSchema } from './schemas.js';
import type { TicketService } from './service.js';

export type TicketDependencies = { service: TicketService; accessTokens: AccessTokens };

export function createTicketRouter({ service, accessTokens }: TicketDependencies) {
  const router = Router();
  router.use('/tickets', requireLogin(accessTokens, 'staff'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/tickets', async (req, res) => {
    const filter = parseBody(listTicketsSchema, req.query);
    res.json(await service.list(getIdentity(res).tenantId, filter));
  });

  router.patch('/tickets/:id', async (req, res) => {
    const { status } = parseBody(changeTicketSchema, req.body);
    const id = readUuid(req.params.id);
    if (!id) throw new HttpError(404, 'ticket_not_found', 'This ticket does not exist.');
    await service.changeStatus(getIdentity(res).tenantId, id, status);
    res.status(204).end();
  });

  return router;
}
