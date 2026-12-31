import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import type { ChatService } from '../chat/service.js';
import type { ChatIdentity } from '../chat/tokens.js';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import { HttpError } from '../http/errors.js';
import { createRateLimiter } from '../http/rate-limit.js';
import { languageOf } from '../lib/language.js';
import { ChannelError, type ChannelAdapter, type ChannelKeys } from './adapter.js';
import { formatReply, readFormAnswer } from './format.js';
import { isSameSecret, type ChannelSecrets } from './secrets.js';
import type { Adapters, ChannelService, FoundConnection } from './service.js';
import { getChannelTexts, INVITED_ONLY, welcomeText } from './texts.js';

/** So many customers can wait for the AI service at the same time. */
const WORKERS = 3;
const MAX_ATTEMPTS = 3;
/** A little longer than a claim, so that work of a server that stopped is found again. */
const RECOVER_AFTER_MS = 130_000;
const SEND_ATTEMPTS = 3;
const SEND_RETRY_MS = 2_000;
const MAX_SEND_WAIT_MS = 30_000;
const MAX_LENGTH = 1000;

type Job = { event_id: string; tenant_id: string };
type Event = { userId: string; text: string | null };

type Dependencies = {
  database: Database;
  chat: ChatService;
  channels: Pick<ChannelService, 'find'>;
  adapters: Adapters;
  secrets: ChannelSecrets;
  logger: Logger;
  sendRetryMs?: number;
  /** The page where a customer of a messenger fills in an order. */
  orderLink: (identity: ChatIdentity) => Promise<string>;
};

/**
 * Answers the saved messages of Telegram and Messenger. Both want a quick "received", and an
 * answer takes seconds, so the webhook only saves a message and wakes this runner.
 */
export function createChannelRunner({
  database,
  chat,
  channels,
  adapters,
  secrets,
  logger,
  sendRetryMs = SEND_RETRY_MS,
  orderLink,
}: Dependencies) {
  const messagesPerCustomer = createRateLimiter({ limit: 20, windowMs: 10 * 60_000 });
  const workers = new Set<Promise<void>>();
  let stopping = false;
  /** A message came while all workers were busy, or just about to end. */
  let wokenAgain = false;
  let timer: NodeJS.Timeout | undefined;

  function wake() {
    if (stopping) return;
    if (workers.size >= WORKERS) {
      wokenAgain = true;
      return;
    }
    const worker = work()
      .catch((error: unknown) => {
        logger.error({ err: error }, 'Channel runner failed');
        recoverLater();
      })
      .finally(() => {
        workers.delete(worker);
        if (!wokenAgain) return;
        wokenAgain = false;
        wake();
      });
    workers.add(worker);
  }

  function recoverLater() {
    clearTimeout(timer);
    if (!stopping) timer = setTimeout(wake, RECOVER_AFTER_MS).unref();
  }

  async function work() {
    while (!stopping) {
      const [job] = await database.$queryRaw<Job[]>`
        SELECT event_id, tenant_id FROM claim_channel_event()`;
      if (!job) return;
      await processEvent(job);
      // The next message of this customer had to wait for this one.
      wake();
    }
  }

  async function processEvent({ event_id: id, tenant_id: tenantId }: Job) {
    const log = logger.child({ eventId: id });
    const event = await withTenant(database, tenantId, (tx) =>
      tx.channelEvent.findUnique({ where: { id } }),
    );
    const connection = event && (await channels.find(event.connectionId));
    // The owner has disconnected the channel.
    if (!event || !connection) return;

    const finish = (status: 'pending' | 'done' | 'failed') =>
      withTenant(database, tenantId, (tx) =>
        tx.channelEvent.updateMany({
          where: { id },
          // The text can hold a contact, so it goes as soon as it is not needed.
          data: { status, lockedAt: null, ...(status !== 'pending' && { text: null }) },
        }),
      );
    const adapter = adapters[connection.channel];
    const { keys } = connection;
    const { externalUserId: userId, text } = event;
    try {
      // Only a courtesy, so a failure does not matter.
      void adapter.showTyping(keys, userId).catch(() => undefined);
      const reply = await answer(connection, { userId, text }, adapter.maxLength);
      if (reply !== null) await send(adapter, keys, userId, reply);
      await finish('done');
    } catch (error) {
      if (error instanceof ChannelError) {
        // The answer is saved, but the customer may have blocked the bot.
        log.warn({ reason: error.message }, 'A reply could not be sent');
        await finish('failed');
        return;
      }
      log.error({ err: error, attempts: event.attempts }, 'A message could not be answered');
      const giveUp = event.attempts >= MAX_ATTEMPTS;
      await finish(giveUp ? 'failed' : 'pending');
      if (giveUp) {
        const { failed } = getChannelTexts(languageOf(text ?? ''));
        await adapter.send(keys, userId, failed).catch(() => undefined);
      }
    }
  }

  /** Null when a person will answer. */
  async function answer(
    connection: FoundConnection,
    { userId, text }: Event,
    maxLength: number,
  ): Promise<string | null> {
    const { id: connectionId, tenantId, channel } = connection;
    const texts = getChannelTexts(languageOf(text ?? ''));
    let conversationId = await findConversation(connection, userId);

    const command = /^\/start(?:\s+(\S+))?\s*$/.exec(text ?? '');
    const invited = isSameSecret(command?.[1], secrets.inviteCode(connectionId));
    // At Messenger, only people with a role in the Meta app can write while it is not published.
    if (!conversationId && channel === 'telegram' && !invited) return INVITED_ONLY;
    conversationId ??= await createConversation(connection, userId);
    if (command) return welcomeText(await readBusinessName(tenantId));

    if (messagesPerCustomer.hit(`${connectionId}:${userId}`) !== null) return texts.too_many;
    if (!text?.trim()) return texts.text_only;

    const identity: ChatIdentity = { tenantId, conversationId };
    const { messages } = await chat.getChat(identity);
    const form = messages.at(-1)?.form;
    const question = messages.findLast(({ role }) => role === 'customer')?.text ?? '';
    const filled = form && readFormAnswer(form, text, question);
    try {
      const { message } =
        filled?.type === 'order'
          ? await chat.checkOrder(identity, channel, filled)
          : filled?.type === 'ticket'
            ? await chat.openTicket(identity, channel, filled)
            : await chat.send(identity, channel, text.trim().slice(0, MAX_LENGTH));
      if (!message) return null;
      const reply = formatReply(message, maxLength);
      return message.form?.type === 'purchase' ? `${reply}\n\n${await orderLink(identity)}` : reply;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      if (error.code === 'order_not_found') {
        return getChannelTexts(languageOf(question)).order_not_found;
      }
      if (error.status === 429) return texts.too_many;
      throw error;
    }
  }

  function findConversation({ id: connectionId, tenantId }: FoundConnection, userId: string) {
    return withTenant(database, tenantId, async (tx) => {
      const found = await tx.conversation.findFirst({
        where: { connectionId, externalUserId: userId },
        select: { id: true },
      });
      return found?.id;
    });
  }

  function createConversation(connection: FoundConnection, userId: string) {
    const { id: connectionId, tenantId, channel } = connection;
    const id = randomUUID();
    return withTenant(database, tenantId, async (tx) => {
      await tx.conversation.create({
        data: { id, tenantId, channel, connectionId, externalUserId: userId },
      });
      return id;
    });
  }

  function readBusinessName(tenantId: string) {
    return withTenant(database, tenantId, async (tx) => {
      const { name } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      return name;
    });
  }

  async function send(adapter: ChannelAdapter, keys: ChannelKeys, userId: string, text: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await adapter.send(keys, userId, text);
      } catch (error) {
        if (!(error instanceof ChannelError) || attempt >= SEND_ATTEMPTS) throw error;
        const { status, retryAfterMs = sendRetryMs } = error;
        const canRetry = status === null || status === 429 || status >= 500;
        if (!canRetry || retryAfterMs > MAX_SEND_WAIT_MS) throw error;
        await sleep(retryAfterMs);
      }
    }
  }

  return {
    /** Call it whenever a message was saved. */
    wake,
    /** Call it once. Also looks later for messages that the last server could not finish. */
    start() {
      wake();
      recoverLater();
    },
    /** Resolves when the current answers are sent. */
    async stop() {
      stopping = true;
      clearTimeout(timer);
      await Promise.all(workers);
    },
  };
}
