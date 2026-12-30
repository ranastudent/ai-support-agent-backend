import { createHmac } from 'node:crypto';
import { z } from 'zod';
import {
  callChannel,
  type ChannelAdapter,
  type ChannelKeys,
  type IncomingMessage,
} from './adapter.js';
import { isSameSecret } from './secrets.js';

const API = 'https://graph.facebook.com/v26.0';

const accountSchema = z.object({ id: z.string(), name: z.string() });

const webhookSchema = z.object({
  object: z.literal('page'),
  entry: z.array(z.object({ id: z.string(), messaging: z.array(z.unknown()).default([]) })),
});
const messageSchema = z.object({
  sender: z.object({ id: z.string() }),
  message: z.object({
    mid: z.string(),
    text: z.string().optional(),
    /** A message that the Page itself sent. */
    is_echo: z.boolean().optional(),
  }),
});

const hmac = (secret: string, content: string | Buffer) =>
  createHmac('sha256', secret).update(content).digest('hex');

/** See https://developers.facebook.com/documentation/business-messaging/messenger-platform */
export function createMessenger(): ChannelAdapter {
  const call = (keys: ChannelKeys, name: string, path: string, body?: object) => {
    const url = new URL(`${API}${path}`);
    url.searchParams.set('access_token', keys.token);
    // Meta refuses the request when the secret does not belong to the app of the token.
    url.searchParams.set('appsecret_proof', hmac(keys.appSecret ?? '', keys.token));
    return callChannel(`Messenger ${name}`, url.href, body);
  };
  const act = (keys: ChannelKeys, name: string, userId: string, content: object) =>
    call(keys, name, '/me/messages', { recipient: { id: userId }, ...content });

  return {
    maxLength: 2000,
    async getAccount(keys) {
      const { id, name } = accountSchema.parse(await call(keys, 'account', '/me?fields=id,name'));
      return { externalId: id, name };
    },
    /** The owner also enters the address of the webhook at Meta. No API does that for a Page. */
    async subscribe(keys) {
      await call(keys, 'subscribe', '/me/subscribed_apps', { subscribed_fields: ['messages'] });
    },
    /** Meta stops when the owner removes the webhook. Until then it gets refused here. */
    unsubscribe: () => Promise.resolve(),
    async showTyping(keys, userId) {
      await act(keys, 'typing', userId, { sender_action: 'typing_on' });
    },
    async send(keys, userId, text) {
      await act(keys, 'send', userId, { messaging_type: 'RESPONSE', message: { text } });
    },
  };
}

/** Meta signs the exact bytes of the body with the secret of the app. */
export function isSignedByMeta(body: Buffer, signature: unknown, appSecret: string): boolean {
  return isSameSecret(signature, `sha256=${hmac(appSecret, body)}`);
}

/** One request can hold several messages. Other events, such as "seen", are left out. */
export function readMessengerEvents(body: unknown, pageId: string): IncomingMessage[] {
  const entries = webhookSchema.safeParse(body).data?.entry ?? [];
  return entries
    .filter(({ id }) => id === pageId)
    .flatMap(({ messaging }) => messaging)
    .flatMap((event) => {
      const { sender, message } = messageSchema.safeParse(event).data ?? {};
      if (!sender || !message || message.is_echo) return [];
      return [{ eventId: message.mid, userId: sender.id, text: message.text ?? null }];
    });
}
