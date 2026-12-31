import 'dotenv/config';
import { createAiProvider } from './ai/provider.js';
import { createGoogleVerifier } from './auth/google.js';
import { createAuthService } from './auth/service.js';
import { createFailureReporter } from './alerts/alerts.js';
import { createAccessTokens } from './auth/tokens.js';
import { createBusinessService } from './business/service.js';
import { createMessenger } from './channels/messenger.js';
import { createChannelRunner } from './channels/runner.js';
import { createChannelSecrets } from './channels/secrets.js';
import { createChannelService } from './channels/service.js';
import { createTelegram } from './channels/telegram.js';
import { createAgent } from './chat/agent.js';
import { createConversationService } from './chat/conversations.js';
import { createSearch } from './chat/search.js';
import { createChatService } from './chat/service.js';
import { createLook, deleteOldPictures } from './chat/pictures.js';
import { deleteOldVoice } from './chat/recordings.js';
import { createChatTokens } from './chat/tokens.js';
import { createListen, createOpenLive } from './chat/voice.js';
import { loadEnv, type Env } from './config/env.js';
import { createDatabase } from './db/client.js';
import { createRedis } from './db/redis.js';
import { extractPassages } from './documents/extract.js';
import { createDocumentRunner } from './documents/runner.js';
import { createDocumentService } from './documents/service.js';
import { createApp } from './http/app.js';
import { createLogger } from './lib/logger.js';
import { createPush } from './notifications/push.js';
import { createNotificationService } from './notifications/service.js';
import { createOrderService } from './orders/service.js';
import { createReportService } from './reports/service.js';
import { createShopService } from './shop/service.js';
import { createTeamService } from './team/service.js';
import { createTeachingService } from './teaching/service.js';
import { createTicketService } from './tickets/service.js';
import { createUsageService } from './usage/service.js';
import { createWidgetService } from './widget/service.js';

function readEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}

const env = readEnvOrExit();
const logger = createLogger({
  level: env.LOG_LEVEL,
  secrets: [env.DATABASE_URL, env.REDIS_URL, env.JWT_SECRET, env.GEMINI_API_KEY],
});
const database = createDatabase(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL, logger);

const ai = createAiProvider(env);
const runner = ai && createDocumentRunner({ database, embeddings: ai.embeddings, logger });
const agent = ai && createAgent(createSearch(database, ai.embeddings), ai.answers, logger);

const publicUrl = (env.PUBLIC_URL ?? env.RENDER_EXTERNAL_URL)?.replace(/\/$/, '');
// Push services want an address with https, also from a computer of a developer.
const contact = publicUrl?.startsWith('https://') ? publicUrl : 'https://example.com';
const notifications = createNotificationService({
  database,
  push: createPush(env.JWT_SECRET, contact),
  logger,
});

const chat = createChatService({
  database,
  agent,
  listen: ai && createListen(ai.transcribers, logger),
  look: ai && createLook(ai.pictureReaders, logger),
  openLive: ai?.live && createOpenLive(ai.live, logger),
  dailyAnswerLimit: env.DAILY_ANSWER_LIMIT,
  notify: notifications.notify,
  deliver: (...message) => channels.deliver(...message),
});

const channelSecrets = createChannelSecrets(env.JWT_SECRET);
const adapters = { telegram: createTelegram(), messenger: createMessenger() };
const channels = createChannelService({
  database,
  secrets: channelSecrets,
  adapters,
  publicUrl,
  logger,
});
const chatTokens = createChatTokens(env.JWT_SECRET);
const channelRunner = createChannelRunner({
  // After the #, so that no server log ever holds the key of the chat.
  orderLink: async (identity) =>
    `${env.CORS_ORIGINS[0] ?? ''}/order.html#${await chatTokens.sign(identity)}`,
  database,
  chat,
  channels,
  adapters,
  secrets: channelSecrets,
  logger,
});

const accessTokens = createAccessTokens(env.JWT_SECRET);
const app = createApp({
  logger,
  corsOrigins: env.CORS_ORIGINS,
  checks: {
    database: () => database.$queryRaw`SELECT 1`,
    redis: redis ? () => redis.ping() : null,
  },
  auth: {
    service: createAuthService(database),
    accessTokens,
    verifyGoogle: env.GOOGLE_CLIENT_ID ? createGoogleVerifier(env.GOOGLE_CLIENT_ID) : undefined,
    clientIpHeader: env.CLIENT_IP_HEADER,
    secureCookies: env.NODE_ENV === 'production',
  },
  documents: {
    service: createDocumentService(database, extractPassages),
    wakeRunner: runner && runner.wake,
  },
  widgets: createWidgetService(database),
  chat: {
    service: chat,
    tokens: chatTokens,
  },
  reportFailure: createFailureReporter({
    database,
    notify: notifications.notify,
    logger,
    email: env.ALERT_EMAIL?.trim().toLowerCase(),
  }),
  business: createBusinessService(database, async (tenantId) => {
    const connected = await channels.list(tenantId);
    for (const { id } of connected.channels) await channels.disconnect(tenantId, id);
  }),
  conversations: createConversationService(database, (...message) => channels.deliver(...message)),
  notifications,
  orders: createOrderService(database),
  reports: createReportService(database),
  shop: createShopService(database),
  team: createTeamService(database, accessTokens),
  teaching: createTeachingService(database),
  tickets: createTicketService(database),
  usage: createUsageService(database),
  channels: { service: channels, secrets: channelSecrets, wake: channelRunner.wake },
});

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Could not start the server');
    process.exit(1);
  }
  logger.info({ port: env.PORT }, 'Server started');
  runner?.wake();
  channelRunner.start();
  Promise.all([deleteOldVoice(database), deleteOldPictures(database)]).catch((err: unknown) =>
    logger.warn({ err }, 'Could not delete old recordings and pictures'),
  );
});

let stopping = false;
function shutDown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Shutting down');

  // Exit anyway if a connection refuses to close.
  setTimeout(() => process.exit(1), 10_000).unref();

  const runnersStopped = Promise.all([runner?.stop(), channelRunner.stop()]);
  server.close(() => {
    redis?.disconnect();
    void runnersStopped.then(() => database.$disconnect()).finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutDown('SIGTERM'));
process.on('SIGINT', () => shutDown('SIGINT'));
