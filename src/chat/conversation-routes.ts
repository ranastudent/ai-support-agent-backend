import { Router } from 'express';
import { z } from 'zod';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { parseBody } from '../http/errors.js';
import { chatProblem } from './problems.js';
import { changeConversationSchema, listConversationsSchema } from './schemas.js';
import type { ChatService } from './service.js';

export type ConversationDependencies = { service: ChatService; accessTokens: AccessTokens };

/** What the owner sees in the dashboard. */
export function createConversationRouter({ service, accessTokens }: ConversationDependencies) {
  const router = Router();
  router.use('/conversations', requireLogin(accessTokens), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/conversations', async (req, res) => {
    const filter = parseBody(listConversationsSchema, req.query);
    res.json(await service.list(getIdentity(res).tenantId, filter));
  });

  router.get('/conversations/:id', async (req, res) => {
    res.json(await service.getConversation(getIdentity(res).tenantId, readId(req.params.id)));
  });

  router.patch('/conversations/:id', async (req, res) => {
    const { status } = parseBody(changeConversationSchema, req.body);
    await service.changeStatus(getIdentity(res).tenantId, readId(req.params.id), status);
    res.status(204).end();
  });

  return router;
}

function readId(value: unknown): string {
  const id = z.uuid().safeParse(value);
  if (!id.success) throw chatProblem('conversation_not_found');
  return id.data;
}
