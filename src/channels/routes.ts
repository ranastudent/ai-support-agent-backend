import express, { Router } from 'express';
import { getIdentity, requireLogin } from '../auth/require-login.js';
import type { AccessTokens } from '../auth/tokens.js';
import { HttpError, parseBody, readUuid } from '../http/errors.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import { isSignedByMeta, readMessengerEvents } from './messenger.js';
import { connectMessengerSchema, connectTelegramSchema } from './schemas.js';
import { isSameSecret, type ChannelSecrets } from './secrets.js';
import type { ChannelService } from './service.js';
import { readTelegramUpdate } from './telegram.js';

export type ChannelDependencies = {
  service: ChannelService;
  secrets: ChannelSecrets;
  /** Tells the runner that a message is waiting. */
  wake: () => void;
  accessTokens: AccessTokens;
};

/** What the owner does in the dashboard. */
export function createChannelRouter({ service, accessTokens }: ChannelDependencies) {
  const router = Router();
  const connects = createRateLimiter({ limit: 20, windowMs: 60 * 60_000 });
  router.use('/channels', requireLogin(accessTokens, 'owner'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/channels', async (_req, res) => {
    res.json(await service.list(getIdentity(res).tenantId));
  });

  router.post('/channels/telegram', async (req, res) => {
    const { tenantId } = getIdentity(res);
    const keys = parseBody(connectTelegramSchema, req.body);
    enforceLimit(connects, tenantId);
    res.status(201).json(await service.connect(tenantId, 'telegram', keys));
  });

  router.post('/channels/messenger', async (req, res) => {
    const { tenantId } = getIdentity(res);
    const keys = parseBody(connectMessengerSchema, req.body);
    enforceLimit(connects, tenantId);
    res.status(201).json(await service.connect(tenantId, 'messenger', keys));
  });

  router.delete('/channels/:id', async (req, res) => {
    const id = readUuid(req.params.id);
    if (!id) throw new HttpError(404, 'channel_not_found', 'This channel is not connected.');
    await service.disconnect(getIdentity(res).tenantId, id);
    res.status(204).end();
  });

  return router;
}

const forbidden = () => new HttpError(403, 'forbidden', 'This request is not from the channel.');

/**
 * What Telegram and Meta call. It must come before the JSON parser of the app, because Meta signs
 * the exact bytes of the body.
 */
export function createWebhookRouter({ service, secrets, wake }: ChannelDependencies) {
  const router = Router();
  const readBytes = express.raw({ type: () => true, limit: '1mb' });

  router.post('/webhooks/telegram/:id', readBytes, async (req, res) => {
    const id = readUuid(req.params.id);
    // Checked before anything else, so a forged request costs no query.
    const secret = req.get('x-telegram-bot-api-secret-token');
    if (!id || !isSameSecret(secret, secrets.webhookSecret(id))) throw forbidden();
    const message = readTelegramUpdate(readJson(req.body));
    const connection = message && (await service.find(id));
    if (connection) {
      await service.receive(connection, [message]);
      wake();
    }
    res.json({});
  });

  /** Meta asks once, when the owner enters the address there. */
  router.get('/webhooks/messenger/:id', (req, res) => {
    const id = readUuid(req.params.id);
    const { 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
    if (!id || !isSameSecret(token, secrets.webhookSecret(id))) throw forbidden();
    if (typeof challenge !== 'string' || !/^[\w-]{1,200}$/.test(challenge)) throw forbidden();
    res.type('text/plain').send(challenge);
  });

  router.post('/webhooks/messenger/:id', readBytes, async (req, res) => {
    const id = readUuid(req.params.id);
    const connection = id && (await service.find(id));
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!connection || connection.channel !== 'messenger') throw forbidden();
    if (!isSignedByMeta(body, req.get('x-hub-signature-256'), connection.keys.appSecret ?? '')) {
      throw forbidden();
    }
    const messages = readMessengerEvents(readJson(body), connection.externalId);
    if (messages.length > 0) {
      await service.receive(connection, messages);
      wake();
    }
    res.json({});
  });

  return router;
}

function readJson(body: unknown): unknown {
  try {
    return Buffer.isBuffer(body) ? JSON.parse(body.toString('utf8')) : null;
  } catch {
    return null;
  }
}
