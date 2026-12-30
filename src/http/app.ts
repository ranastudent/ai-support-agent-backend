import cors from 'cors';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { createAuthRouter, type AuthDependencies } from '../auth/routes.js';
import { createDocumentRouter, type DocumentDependencies } from '../documents/routes.js';
import { HttpError } from './errors.js';
import { getStatus, type StatusChecks } from './status.js';

export type AppDependencies = {
  logger: Logger;
  corsOrigins: string[];
  checks: StatusChecks;
  auth: Omit<AuthDependencies, 'allowedOrigins'>;
  documents: Omit<DocumentDependencies, 'accessTokens'>;
};

export function createApp({ logger, corsOrigins, checks, auth, documents }: AppDependencies) {
  const app = express();

  // Render puts exactly one proxy in front of the app.
  app.set('trust proxy', 1);

  // Log only what helps debugging. Headers and IP addresses are left out on purpose.
  app.use(
    pinoHttp<Request, Response>({
      logger,
      autoLogging: { ignore: (req) => req.url === '/health' },
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: req.url.split('?')[0],
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  // Render calls this every few seconds, so it must not touch the database:
  // that would keep the free Neon database awake and use up its monthly hours.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/v1/status', async (_req, res) => {
    const report = await getStatus(checks);
    res.status(report.status === 'ok' ? 200 : 503).json(report);
  });

  app.use('/api/v1', createAuthRouter({ ...auth, allowedOrigins: corsOrigins }));
  app.use('/api/v1', createDocumentRouter({ ...documents, accessTokens: auth.accessTokens }));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } });
  });

  const handleError: ErrorRequestHandler = (error: unknown, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error instanceof HttpError) {
      const { fields, retryAfterSeconds } = error.extra;
      if (retryAfterSeconds) res.set('Retry-After', String(retryAfterSeconds));
      res
        .status(error.status)
        .json({ error: { code: error.code, message: error.message, fields } });
      return;
    }
    const status = clientErrorStatus(error);
    if (status) {
      res.status(status).json({ error: { code: 'bad_request', message: 'Invalid request' } });
      return;
    }
    req.log.error({ err: error }, 'Unhandled error');
    res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong' } });
  };
  app.use(handleError);

  return app;
}

/** Express marks bad input (such as broken JSON) with a 4xx status. */
function clientErrorStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('status' in error)) return null;
  const { status } = error;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}
