import { z } from 'zod';
import { callChannel, type ChannelAdapter, type IncomingMessage } from './adapter.js';

const API = 'https://api.telegram.org';

const accountSchema = z.object({
  result: z.object({ id: z.number(), username: z.string() }),
});

const updateSchema = z.object({
  update_id: z.number(),
  message: z.object({
    chat: z.object({ id: z.number(), type: z.string() }),
    from: z.object({ is_bot: z.boolean() }).optional(),
    text: z.string().optional(),
  }),
});

/** See https://core.telegram.org/bots/api */
export function createTelegram(): ChannelAdapter {
  const call = (token: string, method: string, body?: object) =>
    callChannel(`Telegram ${method}`, `${API}/bot${token}/${method}`, body);

  return {
    maxLength: 4096,
    async getAccount({ token }) {
      const { id, username } = accountSchema.parse(await call(token, 'getMe')).result;
      return { externalId: String(id), name: username };
    },
    async subscribe({ token }, { url, secret }) {
      await call(token, 'setWebhook', {
        url,
        secret_token: secret,
        allowed_updates: ['message'],
        drop_pending_updates: true,
      });
    },
    async unsubscribe({ token }) {
      await call(token, 'deleteWebhook', {});
    },
    async showTyping({ token }, userId) {
      await call(token, 'sendChatAction', { chat_id: userId, action: 'typing' });
    },
    async send({ token }, userId, text) {
      // Without a parse mode, nothing in the text can become a link or a format.
      await call(token, 'sendMessage', {
        chat_id: userId,
        text,
        link_preview_options: { is_disabled: true },
      });
    },
  };
}

/** Returns null for anything that is not a new message from a person in a private chat. */
export function readTelegramUpdate(body: unknown): IncomingMessage | null {
  const update = updateSchema.safeParse(body).data;
  if (!update) return null;
  const { chat, from, text } = update.message;
  if (chat.type !== 'private' || from?.is_bot) return null;
  return { eventId: String(update.update_id), userId: String(chat.id), text: text ?? null };
}
