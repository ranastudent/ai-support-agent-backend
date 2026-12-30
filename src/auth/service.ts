import { randomBytes, randomUUID } from 'node:crypto';
import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import { Prisma } from '../generated/prisma/client.js';
import type { GoogleIdentity } from './google.js';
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

type NewOwner = { email: string } & (
  { passwordHash: string } | { googleId: string; emailVerified: true }
);

type GoogleLogin =
  | { result: 'logged_in' | 'signed_up'; session: Session }
  | { result: 'email_has_password' | 'needs_business_name' };

type GoogleLink = 'linked' | 'no_account' | 'email_differs' | 'has_other_google' | 'google_in_use';

/**
 * Two browser tabs can send the same refresh token at the same moment. For this long,
 * a token that was just replaced still works. After that, using it again means theft.
 */
export const ROTATION_GRACE_MS = 30_000;

export function createAuthService(database: Database) {
  // Checked when the email is unknown, so both cases take the same time.
  const decoyHash = hashPassword(randomUUID());

  /** Returns null when the email or the Google account already has an account. */
  async function createAccount(businessName: string, owner: NewOwner): Promise<Session | null> {
    const tenantId = randomUUID();
    try {
      return await withTenant(database, tenantId, async (tx) => {
        await tx.tenant.create({
          data: { id: tenantId, name: businessName, slug: createSlug(businessName) },
        });
        const user = await tx.user.create({ data: { ...owner, tenantId } });
        return issueToken(tx, { tenantId, userId: user.id }, randomUUID());
      });
    } catch (error) {
      if (isDuplicateUser(error)) return null;
      throw error;
    }
  }

  function startSession(identity: Identity): Promise<Session> {
    return withTenant(database, identity.tenantId, async (tx) => {
      await tx.refreshToken.deleteMany({
        where: { userId: identity.userId, expiresAt: { lte: new Date() } },
      });
      return issueToken(tx, identity, randomUUID());
    });
  }

  async function findLogin(email: string) {
    const [login] = await database.$queryRaw<
      { user_id: string; tenant_id: string; password_hash: string | null }[]
    >`SELECT user_id, tenant_id, password_hash FROM find_login(${email})`;
    return login;
  }

  async function logInByGoogleId(googleId: string): Promise<GoogleLogin | null> {
    const [login] = await database.$queryRaw<
      { user_id: string; tenant_id: string }[]
    >`SELECT user_id, tenant_id FROM find_google_login(${googleId})`;
    if (!login) return null;
    const session = await startSession({ tenantId: login.tenant_id, userId: login.user_id });
    return { result: 'logged_in', session };
  }

  return {
    /** Returns null when the email already has an account. */
    async signUp({ businessName, email, password }: SignupInput): Promise<Session | null> {
      return createAccount(businessName, { email, passwordHash: await hashPassword(password) });
    },

    /** Returns null for a wrong email or password, without saying which. */
    async logIn({ email, password }: LoginInput): Promise<Session | null> {
      const login = await findLogin(email);
      // An account that uses only Google has no hash. It must look like a wrong password.
      const matches = await verifyPassword(password, login?.password_hash ?? (await decoyHash));
      if (!login?.password_hash || !matches) return null;
      return startSession({ tenantId: login.tenant_id, userId: login.user_id });
    },

    /**
     * Logs in with Google, or creates an account when `businessName` is given.
     *
     * An account with the same email is never connected here. Password signups do not prove
     * who owns the email, so a stranger may have created that account.
     */
    async logInWithGoogle(
      { googleId, email }: GoogleIdentity,
      businessName?: string,
    ): Promise<GoogleLogin> {
      const known = await logInByGoogleId(googleId);
      if (known) return known;
      if (await findLogin(email)) return { result: 'email_has_password' };
      if (!businessName) return { result: 'needs_business_name' };

      const session = await createAccount(businessName, { email, googleId, emailVerified: true });
      if (session) return { result: 'signed_up', session };
      // Another request was faster: a second click, or a password signup with this email.
      return (await logInByGoogleId(googleId)) ?? { result: 'email_has_password' };
    },

    /** Lets a logged-in user log in with Google too. This also proves the email. */
    async linkGoogle({ tenantId, userId }: Identity, google: GoogleIdentity): Promise<GoogleLink> {
      try {
        return await withTenant(database, tenantId, async (tx) => {
          const user = await tx.user.findUnique({ where: { id: userId } });
          if (!user) return 'no_account';
          if (user.googleId && user.googleId !== google.googleId) return 'has_other_google';
          if (user.email !== google.email) return 'email_differs';
          await tx.user.update({
            where: { id: userId },
            data: { googleId: google.googleId, emailVerified: true },
          });
          return 'linked';
        });
      } catch (error) {
        if (isDuplicateUser(error)) return 'google_in_use';
        throw error;
      }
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
          include: { tenant: { select: { id: true, name: true } } },
        });
        if (!user) return null;
        const { id, email, emailVerified, googleId, passwordHash } = user;
        return {
          user: {
            id,
            email,
            emailVerified,
            hasGoogle: googleId !== null,
            hasPassword: passwordHash !== null,
          },
          business: user.tenant,
        };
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
