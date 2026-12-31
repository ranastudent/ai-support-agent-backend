import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import { Prisma, type ChannelConnection } from '../generated/prisma/client.js';
import { chatProblem } from '../chat/problems.js';
import { HttpError } from '../http/errors.js';
import {
  ChannelError,
  type Account,
  type ChannelAdapter,
  type ChannelKeys,
  type IncomingMessage,
} from './adapter.js';
import type { ChannelInfo, ChannelList } from './schemas.js';
import type { ChannelSecrets } from './secrets.js';

export type ExternalChannel = 'telegram' | 'messenger';
export type Adapters = Record<ExternalChannel, ChannelAdapter>;

type Dependencies = {
  database: Database;
  secrets: ChannelSecrets;
  adapters: Adapters;
  /** The address of this API on the internet. Without it, no channel can reach the server. */
  publicUrl: string | undefined;
  logger: Logger;
};

/** What a webhook needs before it knows the tenant. */
export type FoundConnection = {
  id: string;
  tenantId: string;
  channel: ExternalChannel;
  externalId: string;
  keys: ChannelKeys;
};

const NAMES = { telegram: 'Telegram', messenger: 'Meta' } as const;

/** Connects bots and Pages, and saves the messages they bring. The runner answers them. */
export function createChannelService(deps: Dependencies) {
  const { database, secrets, adapters, publicUrl, logger } = deps;

  const readKeys = (id: string, sealed: string) =>
    JSON.parse(secrets.decrypt(id, sealed)) as ChannelKeys;

  function toInfo({ id, channel, name, createdAt }: ChannelConnection): ChannelInfo {
    const isTelegram = channel === 'telegram';
    return {
      id,
      channel: isTelegram ? 'telegram' : 'messenger',
      name,
      createdAt: createdAt.toISOString(),
      inviteLink: isTelegram ? `https://t.me/${name}?start=${secrets.inviteCode(id)}` : null,
      webhook: isTelegram
        ? null
        : { url: webhookUrl('messenger', id), verifyToken: secrets.webhookSecret(id) },
    };
  }

  const webhookUrl = (channel: ExternalChannel, id: string) =>
    `${publicUrl ?? ''}/api/v1/webhooks/${channel}/${id}`;

  /** Saves the connection, or gives a known bot of this business its new keys. */
  function save(tenantId: string, channel: ExternalChannel, account: Account, keys: ChannelKeys) {
    const { externalId, name } = account;
    return withTenant(database, tenantId, async (tx) => {
      const known = await tx.channelConnection.findFirst({ where: { channel, externalId } });
      const id = known?.id ?? randomUUID();
      const encryptedSecret = secrets.encrypt(id, JSON.stringify(keys));
      const connection = known
        ? await tx.channelConnection.update({ where: { id }, data: { name, encryptedSecret } })
        : await tx.channelConnection.create({
            data: { id, tenantId, channel, externalId, name, encryptedSecret },
          });
      return { connection, isNew: !known };
    });
  }

  const remove = (tenantId: string, id: string) =>
    withTenant(database, tenantId, (tx) => tx.channelConnection.deleteMany({ where: { id } }));

  return {
    async list(tenantId: string): Promise<ChannelList> {
      const rows = await withTenant(database, tenantId, (tx) =>
        tx.channelConnection.findMany({ orderBy: { createdAt: 'asc' } }),
      );
      return { channels: rows.map(toInfo) };
    },

    async connect(
      tenantId: string,
      channel: ExternalChannel,
      keys: ChannelKeys,
    ): Promise<ChannelInfo> {
      if (!publicUrl) {
        throw new HttpError(503, 'channels_unavailable', 'Channels are not set up on this server.');
      }
      const adapter = adapters[channel];
      try {
        const account = await adapter.getAccount(keys);
        const { connection, isNew } = await save(tenantId, channel, account, keys);
        const { id } = connection;
        try {
          const webhook = { url: webhookUrl(channel, id), secret: secrets.webhookSecret(id) };
          await adapter.subscribe(keys, webhook);
        } catch (error) {
          if (isNew) await remove(tenantId, id);
          throw error;
        }
        return toInfo(connection);
      } catch (error) {
        throw toProblem(error, channel);
      }
    },

    async disconnect(tenantId: string, id: string): Promise<void> {
      const connection = await withTenant(database, tenantId, (tx) =>
        tx.channelConnection.findUnique({ where: { id } }),
      );
      if (!connection) {
        throw new HttpError(404, 'channel_not_found', 'This channel is not connected.');
      }
      try {
        const channel = connection.channel as ExternalChannel;
        await adapters[channel].unsubscribe(readKeys(id, connection.encryptedSecret));
      } catch (error) {
        // The owner may have deleted the bot already. Its messages are refused from now on anyway.
        const reason = error instanceof Error ? error.message : 'unknown';
        logger.warn({ connectionId: id, reason }, 'A channel could not be unsubscribed');
      }
      await remove(tenantId, id);
    },

    async find(id: string): Promise<FoundConnection | null> {
      const [row] = await database.$queryRaw<
        { tenantId: string; channel: ExternalChannel; externalId: string; sealed: string }[]
      >`
        SELECT tenant_id AS "tenantId", channel::text AS channel, external_id AS "externalId",
          encrypted_secret AS sealed
        FROM find_channel_connection(${id}::uuid)`;
      if (!row) return null;
      const { sealed, ...connection } = row;
      return { id, ...connection, keys: readKeys(id, sealed) };
    },

    /** Sends a text that a person of the business wrote. */
    async deliver(tenantId: string, id: string, userId: string, text: string): Promise<void> {
      const connection = await withTenant(database, tenantId, (tx) =>
        tx.channelConnection.findUnique({ where: { id } }),
      );
      if (!connection) throw chatProblem('channel_disconnected');
      const { channel, encryptedSecret } = connection;
      try {
        const adapter = adapters[channel as ExternalChannel];
        await adapter.send(readKeys(id, encryptedSecret), userId, text);
      } catch (error) {
        if (!(error instanceof ChannelError)) throw error;
        logger.warn({ reason: error.message }, 'A reply of a person could not be sent');
        throw chatProblem('not_delivered');
      }
    },

    /** Saves messages once. The channel repeats a delivery when it is not sure that it arrived. */
    async receive(
      { id: connectionId, tenantId }: Pick<FoundConnection, 'id' | 'tenantId'>,
      messages: IncomingMessage[],
    ): Promise<void> {
      await withTenant(database, tenantId, (tx) =>
        tx.channelEvent.createMany({
          data: messages.map(({ eventId, userId, text }) => ({
            tenantId,
            connectionId,
            externalEventId: eventId,
            externalUserId: userId,
            text: text?.replaceAll('\0', '') ?? null,
          })),
          skipDuplicates: true,
        }),
      );
    },
  };
}

export type ChannelService = ReturnType<typeof createChannelService>;

function toProblem(error: unknown, channel: ExternalChannel): unknown {
  const name = NAMES[channel];
  if (error instanceof ChannelError) {
    if (error.status === null || error.status === 429 || error.status >= 500) {
      const text = `${name} does not answer at the moment. Please try again.`;
      return new HttpError(502, 'channel_not_reachable', text);
    }
    return new HttpError(400, 'channel_refused', `${name} did not accept this. Copy it again.`);
  }
  if (error instanceof ZodError) {
    return new HttpError(400, 'channel_refused', `${name} did not send a bot or a Page for this.`);
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    const text = 'This is already connected to another business here. Disconnect it there first.';
    return new HttpError(409, 'channel_in_use', text);
  }
  return error;
}
