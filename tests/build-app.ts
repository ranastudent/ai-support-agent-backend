import type { AuthService } from '../src/auth/service.js';
import { createAccessTokens } from '../src/auth/tokens.js';
import type { DocumentService } from '../src/documents/service.js';
import { createApp, type AppDependencies } from '../src/http/app.js';
import { createLogger } from '../src/lib/logger.js';

export const DASHBOARD = 'https://dashboard.example.com';
export const accessTokens = createAccessTokens('a-secret-used-only-inside-the-tests');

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
    ...overrides,
  });
}
