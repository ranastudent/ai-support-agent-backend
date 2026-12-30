import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { parseBody } from '../http/errors.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import { readFilename } from './file.js';
import { MAX_FILE_BYTES, problem } from './problems.js';
import { uploadQuerySchema } from './schemas.js';
import type { DocumentService } from './service.js';

export type DocumentDependencies = {
  service: DocumentService;
  accessTokens: AccessTokens;
  /** Starts the job runner. Null when no AI provider is set up. */
  wakeRunner: (() => void) | null;
};

/** Files are kept in memory while they are read, so only a few are accepted at once. */
const MAX_UPLOADS_AT_ONCE = 3;

export function createDocumentRouter({ service, accessTokens, wakeRunner }: DocumentDependencies) {
  const router = Router();
  const uploadsPerTenant = createRateLimiter({ limit: 10, windowMs: 60 * 60_000 });
  let uploads = 0;

  const requireRunner: RequestHandler = (_req, _res, next) => {
    if (!wakeRunner) throw problem('documents_unavailable');
    next();
  };

  router.use('/documents', requireLogin(accessTokens), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/documents', async (_req, res) => {
    res.json({ documents: await service.list(getIdentity(res).tenantId) });
  });

  router.post('/documents', requireRunner, async (req, res) => {
    const { tenantId } = getIdentity(res);
    const { filename, type } = readFilename(parseBody(uploadQuerySchema, req.query).filename);
    if (uploads >= MAX_UPLOADS_AT_ONCE) throw problem('uploads_busy');
    enforceLimit(uploadsPerTenant, tenantId);

    const startedAt = Date.now();
    uploads += 1;
    try {
      const bytes = await receiveFile(req, res);
      const document = await service.add(tenantId, { filename, type, bytes });
      wakeRunner?.();
      req.log.info(
        { documentId: document.id, type, bytes: bytes.length, durationMs: Date.now() - startedAt },
        'Document uploaded',
      );
      res.status(201).json(document);
    } finally {
      uploads -= 1;
    }
  });

  router.post('/documents/:id/retry', requireRunner, async (req, res) => {
    const document = await service.retry(getIdentity(res).tenantId, readId(req.params.id));
    wakeRunner?.();
    res.json(document);
  });

  router.delete('/documents/:id', async (req, res) => {
    await service.remove(getIdentity(res).tenantId, readId(req.params.id));
    res.status(204).end();
  });

  return router;
}

const parseFile = express.raw({ type: () => true, limit: MAX_FILE_BYTES });

function receiveFile(req: Request, res: Response): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    parseFile(req, res, (error?: Error & { status?: number }) => {
      const body: unknown = req.body;
      if (error?.status === 413) reject(problem('file_too_large'));
      else if (error) reject(error);
      // A request without a body has no Buffer.
      else resolve(Buffer.isBuffer(body) ? body : Buffer.alloc(0));
    });
  });
}

function readId(value: unknown): string {
  const id = z.uuid().safeParse(value);
  if (!id.success) throw problem('document_not_found');
  return id.data;
}
