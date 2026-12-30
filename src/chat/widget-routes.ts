import { randomUUID } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { clientAddresses } from '../http/client-address.js';
import { parseBody } from '../http/errors.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import type { WidgetService } from '../widget/service.js';
import { chatProblem } from './problems.js';
import { isAllowedTimeZone } from './region.js';
import { sendMessageSchema, startChatSchema } from './schemas.js';
import type { ChatService } from './service.js';
import { CHAT_TOKEN_SECONDS, type ChatIdentity, type ChatTokens } from './tokens.js';

export type ChatDependencies = {
  service: ChatService;
  widgets: Pick<WidgetService, 'findByKey'>;
  tokens: ChatTokens;
  /** The address of the dashboard. Its preview works for every widget. */
  ownOrigins: string[];
  /** See `clientAddresses`. */
  clientIpHeader?: string;
};

const WINDOW_MS = 10 * 60_000;

/** What the widget on a website uses. Its visitors have no account. */
export function createChatRouter(deps: ChatDependencies) {
  const { service, widgets, tokens, ownOrigins, clientIpHeader } = deps;
  const router = Router();
  const startsPerVisitor = createRateLimiter({ limit: 30, windowMs: WINDOW_MS });
  const startsPerConnection = createRateLimiter({ limit: 200, windowMs: WINDOW_MS });
  const messagesPerVisitor = createRateLimiter({ limit: 20, windowMs: WINDOW_MS });
  const messagesPerConnection = createRateLimiter({ limit: 100, windowMs: WINDOW_MS });

  router.use('/chat', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const requireChat: RequestHandler = async (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const identity = token ? await tokens.verify(token) : null;
    if (!identity) throw chatProblem('chat_expired');
    res.locals.chat = identity;
    next();
  };
  const getChat = (res: Response) => res.locals.chat as ChatIdentity;
  const addresses = (req: Request) => clientAddresses(req, clientIpHeader);

  router.post('/chat', async (req, res) => {
    const { key, website, timeZone } = parseBody(startChatSchema, req.body);
    const { connection, visitor } = addresses(req);
    enforceLimit(startsPerConnection, connection);
    enforceLimit(startsPerVisitor, visitor);
    if (!isAllowedTimeZone(timeZone)) throw chatProblem('region_unavailable');

    const widget = await widgets.findByKey(key);
    if (!widget) throw chatProblem('widget_not_found');
    const { tenantId, businessName, title, welcomeMessage, color, allowedOrigins } = widget;
    // Stops other websites from showing the widget. A program could lie about its website.
    const allowed = [...allowedOrigins, ...ownOrigins];
    if (allowedOrigins.length > 0 && !(website && allowed.includes(website))) {
      throw chatProblem('website_not_allowed');
    }
    res.status(201).json({
      token: await tokens.sign({ tenantId, conversationId: randomUUID() }),
      expiresInSeconds: CHAT_TOKEN_SECONDS,
      businessName,
      title,
      welcomeMessage,
      color,
    });
  });

  router.get('/chat/messages', requireChat, async (_req, res) => {
    res.json(await service.getChat(getChat(res)));
  });

  router.post('/chat/messages', requireChat, async (req, res) => {
    const { text } = parseBody(sendMessageSchema, req.body);
    const { connection, visitor } = addresses(req);
    enforceLimit(messagesPerConnection, connection);
    enforceLimit(messagesPerVisitor, visitor);
    res.status(201).json(await service.send(getChat(res), 'web', text));
  });

  return router;
}
