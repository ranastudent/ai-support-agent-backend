import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { HttpError, parseBody, readUuid } from '../http/errors.js';
import { changeMemberSchema, inviteSchema } from './schemas.js';
import type { TeamService } from './service.js';

export type TeamDependencies = { service: TeamService; accessTokens: AccessTokens };

export function createTeamRouter({ service, accessTokens }: TeamDependencies) {
  const router = Router();
  router.use('/team', requireLogin(accessTokens, 'owner'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/team', async (_req, res) => {
    res.json(await service.get(getIdentity(res).tenantId));
  });

  router.post('/team/invitations', async (req, res) => {
    const input = parseBody(inviteSchema, req.body);
    res.status(201).json(await service.invite(getIdentity(res).tenantId, input));
  });

  router.delete('/team/invitations/:id', async (req, res) => {
    await service.cancelInvitation(getIdentity(res).tenantId, readId(req.params.id));
    res.status(204).end();
  });

  router.patch('/team/members/:id', async (req, res) => {
    const { role } = parseBody(changeMemberSchema, req.body);
    await service.changeRole(getIdentity(res).tenantId, readId(req.params.id), role);
    res.status(204).end();
  });

  router.delete('/team/members/:id', async (req, res) => {
    await service.remove(getIdentity(res).tenantId, readId(req.params.id));
    res.status(204).end();
  });

  return router;
}

function readId(value: unknown): string {
  const id = readUuid(value);
  if (!id) throw new HttpError(404, 'member_not_found', 'This person is not in your team.');
  return id;
}
