import cors from 'cors';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { createAuthRouter, type AuthDependencies } from '../auth/routes.js';
import { createBusinessRouter, type BusinessDependencies } from '../business/routes.js';
import {
  createChannelRouter,
  createWebhookRouter,
  type ChannelDependencies,
} from '../channels/routes.js';
import type { ReportFailure } from '../alerts/alerts.js';
import {
  createConversationRouter,
  type ConversationDependencies,
} from '../chat/conversation-routes.js';
import { createChatRouter, type ChatDependencies } from '../chat/widget-routes.js';
import { createDocumentRouter, type DocumentDependencies } from '../documents/routes.js';
import {
  createNotificationRouter,
  type NotificationDependencies,
} from '../notifications/routes.js';
import { createOrderRouter, type OrderDependencies } from '../orders/routes.js';
import { createReportRouter, type ReportDependencies } from '../reports/routes.js';
import { createShopRouter, type ShopDependencies } from '../shop/routes.js';
import { createTeamRouter, type TeamDependencies } from '../team/routes.js';
import { createTeachingRouter, type TeachingDependencies } from '../teaching/routes.js';
import { createTicketRouter, type TicketDependencies } from '../tickets/routes.js';
import { createUsageRouter, type UsageDependencies } from '../usage/routes.js';
import { createWidgetRouter, type WidgetDependencies } from '../widget/routes.js';
import { HttpError } from './errors.js';
import { getStatus, type StatusChecks } from './status.js';

export type AppDependencies = {
  logger: Logger;
  corsOrigins: string[];
  checks: StatusChecks;
  auth: Omit<AuthDependencies, 'allowedOrigins'>;
  documents: Omit<DocumentDependencies, 'accessTokens'>;
  widgets: WidgetDependencies['service'];
  chat: Pick<ChatDependencies, 'tokens' | 'service'>;
  /** Called for every error that is the fault of the server. */
  reportFailure?: ReportFailure;
  business: BusinessDependencies['service'];
  conversations: ConversationDependencies['service'];
  notifications: NotificationDependencies['service'];
  orders: OrderDependencies['service'];
  reports: ReportDependencies['service'];
  shop: ShopDependencies['service'];
  team: TeamDependencies['service'];
  teaching: TeachingDependencies['service'];
  tickets: TicketDependencies['service'];
  usage: UsageDependencies['service'];
  channels: Omit<ChannelDependencies, 'accessTokens'>;
};

export function createApp(deps: AppDependencies) {
  const { logger, corsOrigins, checks, auth, documents, widgets, chat } = deps;
  const { accessTokens, clientIpHeader } = auth;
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
  const channels = { ...deps.channels, accessTokens };
  app.use('/api/v1', createWebhookRouter(channels));
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  // Render calls this every few seconds, so it must not touch the database:
  // that would keep the free Neon database awake and use up its monthly hours.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // A website with the widget calls this at once, so the free server is awake before the customer
  // opens the chat. It leaves the database asleep too.
  app.get('/api/v1/wake', (_req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    res.status(204).end();
  });

  app.get('/api/v1/status', async (_req, res) => {
    const report = await getStatus(checks);
    res.status(report.status === 'ok' ? 200 : 503).json(report);
  });

  app.use('/api/v1', createAuthRouter({ ...auth, allowedOrigins: corsOrigins }));
  app.use('/api/v1', createDocumentRouter({ ...documents, accessTokens }));
  app.use('/api/v1', createWidgetRouter({ service: widgets, accessTokens }));
  app.use('/api/v1', createBusinessRouter({ service: deps.business, accessTokens }));
  app.use('/api/v1', createConversationRouter({ service: deps.conversations, accessTokens }));
  app.use('/api/v1', createNotificationRouter({ service: deps.notifications, accessTokens }));
  app.use('/api/v1', createOrderRouter({ service: deps.orders, accessTokens }));
  app.use('/api/v1', createReportRouter({ service: deps.reports, accessTokens }));
  app.use('/api/v1', createShopRouter({ service: deps.shop, accessTokens }));
  app.use('/api/v1', createTeamRouter({ service: deps.team, accessTokens }));
  const { wakeRunner } = documents;
  app.use('/api/v1', createTeachingRouter({ service: deps.teaching, accessTokens, wakeRunner }));
  app.use('/api/v1', createTicketRouter({ service: deps.tickets, accessTokens }));
  app.use('/api/v1', createUsageRouter({ service: deps.usage, accessTokens }));
  app.use('/api/v1', createChannelRouter(channels));
  app.use(
    '/api/v1',
    createChatRouter({ ...chat, widgets, ownOrigins: corsOrigins, clientIpHeader }),
  );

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
    deps.reportFailure?.({ method: req.method, path: req.path });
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
