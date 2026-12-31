import { randomUUID } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { clientAddresses } from '../http/client-address.js';
import { parseBody } from '../http/errors.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import { createByteReader } from '../http/read-bytes.js';
import { purchaseSchema } from '../shop/schemas.js';
import type { WidgetService } from '../widget/service.js';
import { MAX_PICTURE_BYTES } from './pictures.js';
import { chatProblem } from './problems.js';
import { isAllowedTimeZone } from './region.js';
import {
  checkOrderFormSchema,
  pictureCaptionSchema,
  rateChatSchema,
  sendMessageSchema,
  startChatSchema,
  ticketFormSchema,
  voiceQuerySchema,
} from './schemas.js';
import type { ChatService } from './service.js';
import { readMessageId, sendRecording } from './voice-replies.js';
import { MAX_VOICE_BYTES } from './voice.js';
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
/** Recordings are kept in memory while the model listens, so only a few are accepted at once. */
const MAX_RECORDINGS_AT_ONCE = 5;
const readPicture = createByteReader(MAX_PICTURE_BYTES, () => chatProblem('picture_too_large'));
const readRecording = createByteReader(MAX_VOICE_BYTES, () => chatProblem('voice_too_long'));

/** What the widget on a website uses. Its visitors have no account. */
export function createChatRouter(deps: ChatDependencies) {
  const { service, widgets, tokens, ownOrigins, clientIpHeader } = deps;
  const router = Router();
  const startsPerVisitor = createRateLimiter({ limit: 30, windowMs: WINDOW_MS });
  const startsPerConnection = createRateLimiter({ limit: 200, windowMs: WINDOW_MS });
  const messagesPerVisitor = createRateLimiter({ limit: 20, windowMs: WINDOW_MS });
  const messagesPerConnection = createRateLimiter({ limit: 100, windowMs: WINDOW_MS });

  const voicePerTenant = createRateLimiter({ limit: 100, windowMs: 24 * 60 * 60_000 });
  const livePerVisitor = createRateLimiter({ limit: 20, windowMs: WINDOW_MS });
  const livePerConnection = createRateLimiter({ limit: 100, windowMs: WINDOW_MS });
  const livePerTenant = createRateLimiter({ limit: 200, windowMs: 24 * 60 * 60_000 });
  /** Each order costs the shop a phone call, so invented ones must stay few. */
  const purchasesPerVisitor = createRateLimiter({ limit: 5, windowMs: 60 * 60_000 });
  const purchasesPerConnection = createRateLimiter({ limit: 30, windowMs: 60 * 60_000 });
  const picturesPerTenant = createRateLimiter({ limit: 50, windowMs: 24 * 60 * 60_000 });
  let recordings = 0;
  let pictures = 0;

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

  const enforceMessageLimits = (req: Request) => {
    const { connection, visitor } = addresses(req);
    enforceLimit(messagesPerConnection, connection);
    enforceLimit(messagesPerVisitor, visitor);
  };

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

  router.delete('/chat/messages', requireChat, async (req, res) => {
    enforceMessageLimits(req);
    await service.forget(getChat(res));
    res.status(204).end();
  });

  router.post('/chat/messages', requireChat, async (req, res) => {
    const { text } = parseBody(sendMessageSchema, req.body);
    enforceMessageLimits(req);
    res.status(201).json(await service.send(getChat(res), 'web', text));
  });

  /** Reads the recording and gives it to `work`. */
  const withRecording = async <T>(
    req: Request,
    res: Response,
    work: (bytes: Buffer) => Promise<T>,
  ): Promise<T> => {
    enforceMessageLimits(req);
    enforceLimit(voicePerTenant, getChat(res).tenantId);
    if (recordings >= MAX_RECORDINGS_AT_ONCE) throw chatProblem('voice_unavailable');
    recordings += 1;
    try {
      return await work(await readRecording(req, res));
    } finally {
      recordings -= 1;
    }
  };

  router.post('/chat/live-voice', requireChat, async (req, res) => {
    const { language } = parseBody(voiceQuerySchema, req.query);
    const { connection, visitor } = addresses(req);
    enforceLimit(livePerConnection, connection);
    enforceLimit(livePerVisitor, visitor);
    enforceLimit(livePerTenant, getChat(res).tenantId);
    res.status(201).json(await service.openLiveVoice(language));
  });

  router.post('/chat/transcript', requireChat, async (req, res) => {
    const { language } = parseBody(voiceQuerySchema, req.query);
    const text = await withRecording(req, res, (bytes) => service.transcribe(bytes, language));
    res.json({ text });
  });

  router.post('/chat/voice-messages', requireChat, async (req, res) => {
    const { language } = parseBody(voiceQuerySchema, req.query);
    const reply = await withRecording(req, res, (bytes) =>
      service.sendVoice(getChat(res), 'web', bytes, language),
    );
    res.status(201).json(reply);
  });

  router.get('/chat/messages/:id/voice', requireChat, async (req, res) => {
    sendRecording(res, await service.getVoice(getChat(res), readMessageId(req.params.id)));
  });

  /** The body is the picture. The words of the customer are in a header, so no log holds them. */
  router.post('/chat/pictures', requireChat, async (req, res) => {
    const caption = parseBody(pictureCaptionSchema, decodeCaption(req.get('X-Caption')));
    enforceMessageLimits(req);
    enforceLimit(picturesPerTenant, getChat(res).tenantId);
    if (pictures >= MAX_RECORDINGS_AT_ONCE) throw chatProblem('picture_unavailable');
    pictures += 1;
    try {
      const bytes = await readPicture(req, res);
      res.status(201).json(await service.sendPicture(getChat(res), 'web', bytes, caption));
    } finally {
      pictures -= 1;
    }
  });

  router.get('/chat/messages/:id/picture', requireChat, async (req, res) => {
    sendRecording(res, await service.getPicture(getChat(res), readMessageId(req.params.id)));
  });

  router.post('/chat/order', requireChat, async (req, res) => {
    const form = parseBody(checkOrderFormSchema, req.body);
    enforceMessageLimits(req);
    res.status(201).json(await service.checkOrder(getChat(res), 'web', form));
  });

  router.get('/chat/shop', requireChat, async (_req, res) => {
    res.json(await service.getShop(getChat(res)));
  });

  router.post('/chat/purchase', requireChat, async (req, res) => {
    const purchase = parseBody(purchaseSchema, req.body);
    enforceMessageLimits(req);
    const { connection, visitor } = addresses(req);
    enforceLimit(purchasesPerConnection, connection);
    enforceLimit(purchasesPerVisitor, visitor);
    res.status(201).json(await service.purchase(getChat(res), 'web', purchase));
  });

  router.post('/chat/ticket', requireChat, async (req, res) => {
    const form = parseBody(ticketFormSchema, req.body);
    enforceMessageLimits(req);
    res.status(201).json(await service.openTicket(getChat(res), 'web', form));
  });

  router.put('/chat/rating', requireChat, async (req, res) => {
    const rating = parseBody(rateChatSchema, req.body);
    enforceMessageLimits(req);
    await service.rate(getChat(res), rating);
    res.status(204).end();
  });

  return router;
}

/** A header holds only Latin letters, so the browser encodes the text like a part of an address. */
function decodeCaption(header = ''): string | null {
  try {
    return decodeURIComponent(header);
  } catch {
    return null;
  }
}
