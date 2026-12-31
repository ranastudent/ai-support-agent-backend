import { Router } from 'express';
import { getIdentity, requireLogin, requireRole } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { parseBody, readUuid } from '../http/errors.js';
import type { ConversationService } from './conversations.js';
import { chatProblem } from './problems.js';
import { readMessageId, sendRecording } from './voice-replies.js';
import { changeConversationSchema, listConversationsSchema, sendMessageSchema } from './schemas.js';

export type ConversationDependencies = { service: ConversationService; accessTokens: AccessTokens };

/** What the owner sees in the dashboard. */
export function createConversationRouter({ service, accessTokens }: ConversationDependencies) {
  const router = Router();
  router.use('/conversations', requireLogin(accessTokens, 'staff'), (_req, res, next) => {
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

  router.get('/conversations/:id/messages/:messageId/picture', async (req, res) => {
    const { id, messageId } = req.params;
    const { tenantId } = getIdentity(res);
    sendRecording(res, await service.getPicture(tenantId, readId(id), readMessageId(messageId)));
  });

  router.post('/conversations/:id/messages', async (req, res) => {
    const { text } = parseBody(sendMessageSchema, req.body);
    const id = readId(req.params.id);
    res.status(201).json(await service.reply(getIdentity(res).tenantId, id, text));
  });

  router.patch('/conversations/:id', async (req, res) => {
    const change = parseBody(changeConversationSchema, req.body);
    await service.change(getIdentity(res).tenantId, readId(req.params.id), change);
    res.status(204).end();
  });

  router.delete('/conversations/:id', requireRole('manager'), async (req, res) => {
    await service.remove(getIdentity(res).tenantId, readId(req.params.id));
    res.status(204).end();
  });

  return router;
}

function readId(value: unknown): string {
  const id = readUuid(value);
  if (!id) throw chatProblem('conversation_not_found');
  return id;
}
