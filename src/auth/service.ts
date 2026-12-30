import { randomBytes, randomUUID } from 'node:crypto';
import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import { Prisma } from '../generated/prisma/client.js';
import { hashPassword, verifyPassword } from './password.js';
import type { Account, LoginInput, SignupInput } from './schemas.js';
import {
  createRefreshToken,
  hashRefreshToken,
  readRefreshToken,
  REFRESH_TOKEN_SECONDS,
  type Identity,
} from './tokens.js';

export type Session = Identity & { refreshToken: string };

/**
 * Two browser tabs can send the same refresh token at the same moment. For this long,
 * a token that was just replaced still works. After that, using it again means theft.
 */
export const ROTATION_GRACE_MS = 30_000;

export function createAuthService(database: Database) {
  // Checked when the email is unknown, so both cases take the same time.
  const decoyHash = hashPassword(randomUUID());

  return {
    /** Returns null when the email already has an account. */
    async signUp({ businessName, email, password }: SignupInput): Promise<Session | null> {
      const passwordHash = await hashPassword(password);
      const tenantId = randomUUID();
      try {
        return await withTenant(database, tenantId, async (tx) => {
          await tx.tenant.create({
            data: { id: tenantId, name: businessName, slug: createSlug(businessName) },
          });
          const user = await tx.user.create({ data: { tenantId, email, passwordHash } });
          return issueToken(tx, { tenantId, userId: user.id }, randomUUID());
        });
      } catch (error) {
        if (isDuplicateUser(error)) return null;
        throw error;
      }
    },

    /** Returns null for a wrong email or password, without saying which. */
    async logIn({ email, password }: LoginInput): Promise<Session | null> {
      const [login] = await database.$queryRaw<
        { user_id: string; tenant_id: string; password_hash: string }[]
      >`SELECT user_id, tenant_id, password_hash FROM find_login(${email})`;
      const matches = await verifyPassword(password, login?.password_hash ?? (await decoyHash));
      if (!login || !matches) return null;

      const identity = { tenantId: login.tenant_id, userId: login.user_id };
      return withTenant(database, identity.tenantId, async (tx) => {
        await tx.refreshToken.deleteMany({
          where: { userId: identity.userId, expiresAt: { lte: new Date() } },
        });
        return issueToken(tx, identity, randomUUID());
      });
    },

    /** Swaps a refresh token for a new one. Returns null when the session is over. */
    async refresh(token: string): Promise<Session | null> {
      const parsed = readRefreshToken(token);
      if (!parsed) return null;
      const { tenantId, hash: tokenHash } = parsed;

      return withTenant(database, tenantId, async (tx) => {
        const now = new Date();
        // One statement, so two requests cannot both be the first to use the token.
        const { count } = await tx.refreshToken.updateMany({
          where: { tokenHash, rotatedAt: null, expiresAt: { gt: now } },
          data: { rotatedAt: now },
        });
        const row = await tx.refreshToken.findUnique({ where: { tokenHash } });
        if (!row || row.expiresAt <= now) return null;

        const replacedMs = row.rotatedAt ? now.getTime() - row.rotatedAt.getTime() : 0;
        if (count === 0 && replacedMs > ROTATION_GRACE_MS) {
          await tx.refreshToken.deleteMany({ where: { sessionId: row.sessionId } });
          return null;
        }
        return issueToken(tx, { tenantId, userId: row.userId }, row.sessionId);
      });
    },

    /** Ends this login only. Other devices stay logged in. */
    async logOut(token: string): Promise<void> {
      const parsed = readRefreshToken(token);
      if (!parsed) return;
      await withTenant(database, parsed.tenantId, async (tx) => {
        const row = await tx.refreshToken.findUnique({ where: { tokenHash: parsed.hash } });
        if (row) await tx.refreshToken.deleteMany({ where: { sessionId: row.sessionId } });
      });
    },

    getAccount({ tenantId, userId }: Identity): Promise<Account | null> {
      return withTenant(database, tenantId, async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true, email: true, tenant: { select: { id: true, name: true } } },
        });
        return user && { user: { id: user.id, email: user.email }, business: user.tenant };
      });
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;

async function issueToken(
  tx: TenantTransaction,
  { tenantId, userId }: Identity,
  sessionId: string,
): Promise<Session> {
  const refreshToken = createRefreshToken(tenantId);
  await tx.refreshToken.create({
    data: {
      tenantId,
      userId,
      sessionId,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_SECONDS * 1000),
    },
  });
  return { tenantId, userId, refreshToken };
}

/** The random ending keeps slugs unique and covers names without Latin letters. */
function createSlug(businessName: string): string {
  const base = businessName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${base || 'business'}-${randomBytes(4).toString('hex')}`;
}

function isDuplicateUser(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    error.meta?.modelName === 'User'
  );
}
