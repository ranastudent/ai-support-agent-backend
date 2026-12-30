import { z } from 'zod';

/** A key without spaces around it. The limit is far above the length of real keys. */
const key = (empty: string) =>
  z
    .string({ error: empty })
    .trim()
    .min(1, empty)
    .max(1000, 'This is too long.')
    .regex(/^[\w:.|-]+$/, 'This does not look right. Copy it again without spaces.');

export const connectTelegramSchema = z.object({
  token: key('Paste the token from BotFather.').regex(
    /^\d+:[\w-]{30,}$/,
    'A bot token looks like 123456789:AbC… Copy the whole line from BotFather.',
  ),
});

export const connectMessengerSchema = z.object({
  token: key('Paste the access token of the Page.'),
  appSecret: key('Paste the app secret.'),
});

export const channelSchema = z.object({
  id: z.uuid(),
  channel: z.enum(['telegram', 'messenger']),
  name: z.string().describe('The username of the bot, or the name of the Page'),
  createdAt: z.iso.datetime(),
  inviteLink: z
    .string()
    .nullable()
    .describe('Telegram only. The bot answers people who opened it with this link.'),
  webhook: z
    .object({ url: z.string(), verifyToken: z.string() })
    .nullable()
    .describe('Messenger only. The owner enters both at Meta.'),
});

export const channelListSchema = z.object({ channels: z.array(channelSchema) });

export type ChannelInfo = z.output<typeof channelSchema>;
export type ChannelList = z.output<typeof channelListSchema>;
