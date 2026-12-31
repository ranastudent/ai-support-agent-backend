import { Router, type RequestHandler } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { problem } from '../documents/problems.js';
import { HttpError, parseBody, readUuid } from '../http/errors.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import { teachQuestionSchema, teachSchema } from './schemas.js';
import type { TeachingService } from './service.js';

export type TeachingDependencies = {
  service: TeachingService;
  accessTokens: AccessTokens;
  /** Starts the job runner. Null when no AI provider is set up. */
  wakeRunner: (() => void) | null;
};

export function createTeachingRouter({ service, accessTokens, wakeRunner }: TeachingDependencies) {
  const router = Router();
  const savesPerTenant = createRateLimiter({ limit: 60, windowMs: 60 * 60_000 });
  const mayTeach: RequestHandler = (_req, res, next) => {
    if (!wakeRunner) throw problem('documents_unavailable');
    enforceLimit(savesPerTenant, getIdentity(res).tenantId);
    next();
  };

  router.use('/teaching', requireLogin(accessTokens, 'manager'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/teaching', async (_req, res) => {
    res.json(await service.list(getIdentity(res).tenantId));
  });

  router.post('/teaching/answers', mayTeach, async (req, res) => {
    const { unansweredId, ...input } = parseBody(teachQuestionSchema, req.body);
    const saved = await service.teach(getIdentity(res).tenantId, input, unansweredId);
    wakeRunner?.();
    res.status(201).json(saved);
  });

  router.put('/teaching/answers/:id', mayTeach, async (req, res) => {
    const input = parseBody(teachSchema, req.body);
    const id = readId(req.params.id);
    const saved = await service.change(getIdentity(res).tenantId, id, input);
    wakeRunner?.();
    res.json(saved);
  });

  router.delete('/teaching/answers/:id', async (req, res) => {
    await service.remove(getIdentity(res).tenantId, readId(req.params.id));
    res.status(204).end();
  });

  router.delete('/teaching/questions/:id', async (req, res) => {
    await service.dismiss(getIdentity(res).tenantId, readId(req.params.id));
    res.status(204).end();
  });

  return router;
}

function readId(value: unknown): string {
  const id = readUuid(value);
  if (!id) throw new HttpError(404, 'answer_not_found', 'This answer does not exist.');
  return id;
}
