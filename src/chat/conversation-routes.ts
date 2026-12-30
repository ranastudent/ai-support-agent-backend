import { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { parseBody, readUuid } from '../http/errors.js';
import type { ConversationService } from './conversations.js';
import { chatProblem } from './problems.js';
import { readMessageId, sendRecording } from './voice-replies.js';
import { changeConversationSchema, listConversationsSchema } from './schemas.js';

export type ConversationDependencies = { service: ConversationService; accessTokens: AccessTokens };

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

  router.get('/conversations/:id/messages/:messageId/voice', async (req, res) => {
    const { id, messageId } = req.params;
    const { tenantId } = getIdentity(res);
    sendRecording(res, await service.getVoice(tenantId, readId(id), readMessageId(messageId)));
  });

  router.patch('/conversations/:id', async (req, res) => {
    const { status } = parseBody(changeConversationSchema, req.body);
    await service.changeStatus(getIdentity(res).tenantId, readId(req.params.id), status);
    res.status(204).end();
  });

  return router;
}

function readId(value: unknown): string {
  const id = readUuid(value);
  if (!id) throw chatProblem('conversation_not_found');
  return id;
}
