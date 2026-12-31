import type { AuthService } from '../src/auth/service.js';
import { createAccessTokens, type Identity } from '../src/auth/tokens.js';
import type { BusinessService } from '../src/business/service.js';
import type { ChannelService } from '../src/channels/service.js';
import { createChannelSecrets } from '../src/channels/secrets.js';
import type { ConversationService } from '../src/chat/conversations.js';
import type { ChatService } from '../src/chat/service.js';
import { createChatTokens } from '../src/chat/tokens.js';
import type { DocumentService } from '../src/documents/service.js';
import { createApp, type AppDependencies } from '../src/http/app.js';
import { createLogger } from '../src/lib/logger.js';
import type { NotificationService } from '../src/notifications/service.js';
import type { OrderService } from '../src/orders/service.js';
import type { ReportService } from '../src/reports/service.js';
import type { ShopService } from '../src/shop/service.js';
import type { TeamService } from '../src/team/service.js';
import type { TeachingService } from '../src/teaching/service.js';
import type { TicketService } from '../src/tickets/service.js';
import type { UsageService } from '../src/usage/service.js';
import type { WidgetService } from '../src/widget/service.js';

export const DASHBOARD = 'https://dashboard.example.com';
const SECRET = 'a-secret-used-only-inside-the-tests';
const tokens = createAccessTokens(SECRET);
/** Signs in an owner when a test does not name a role. */
export const accessTokens = {
  ...tokens,
  sign: (identity: Omit<Identity, 'role'> & Partial<Identity>) =>
    tokens.sign({ role: 'owner', ...identity }),
};
export const channelSecrets = createChannelSecrets(SECRET);
export const chatTokens = createChatTokens(SECRET);

/** An app for tests. Without a `service`, any use of accounts fails loudly. */
export function buildApp({
  service = {} as AuthService,
  ...overrides
}: Partial<AppDependencies> & { service?: AuthService } = {}) {
  return createApp({
    logger: createLogger({ level: 'silent' }),
    corsOrigins: [DASHBOARD],
    checks: { database: () => Promise.resolve(), redis: null },
    auth: { service, accessTokens, secureCookies: true },
    documents: { service: {} as DocumentService, wakeRunner: () => undefined },
    widgets: {} as WidgetService,
    chat: { service: {} as ChatService, tokens: chatTokens },
    business: {} as BusinessService,
    conversations: {} as ConversationService,
    notifications: {} as NotificationService,
    orders: {} as OrderService,
    reports: {} as ReportService,
    shop: {} as ShopService,
    team: {} as TeamService,
    teaching: {} as TeachingService,
    tickets: {} as TicketService,
    usage: {} as UsageService,
    channels: { service: {} as ChannelService, secrets: channelSecrets, wake: () => undefined },
    ...overrides,
  });
}
