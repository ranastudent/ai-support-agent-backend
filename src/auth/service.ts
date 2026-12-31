import { randomBytes, randomUUID } from 'node:crypto';
import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import { Prisma } from '../generated/prisma/client.js';
import type { GoogleIdentity } from './google.js';
import { hashPassword, verifyPassword } from './password.js';
import type { Account, InvitationInfo, JoinInput, LoginInput, SignupInput } from './schemas.js';
import {
  createRefreshToken,
  hashRefreshToken,
  readInvitationToken,
  readRefreshToken,
  REFRESH_TOKEN_SECONDS,
  type Identity,
} from './tokens.js';

export type Session = Identity & { refreshToken: string };
/** Whose login it is. The role is read from the database for every new token. */
type Login = Pick<Identity, 'tenantId' | 'userId'>;

type NewLogin = { email: string } & (
  { passwordHash: string } | { googleId: string; emailVerified: true }
);

type Joining = { result: 'joined'; session: Session } | { result: 'link_invalid' | 'email_taken' };
class LinkUsedError extends Error {}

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
  async function createAccount(businessName: string, owner: NewLogin): Promise<Session | null> {
    const tenantId = randomUUID();
    try {
      return await withTenant(database, tenantId, async (tx) => {
        await tx.tenant.create({
          data: { id: tenantId, name: businessName, slug: createSlug(businessName) },
        });
        const user = await tx.user.create({ data: { ...owner, tenantId, role: 'owner' } });
        return issueToken(tx, { tenantId, userId: user.id }, randomUUID());
      });
    } catch (error) {
      if (isDuplicateUser(error)) return null;
      throw error;
    }
  }

  /** Makes the member and uses up the invitation, or does neither. */
  async function join(token: string, member: NewLogin): Promise<Joining> {
    const invitation = readInvitationToken(token);
    if (!invitation) return { result: 'link_invalid' };
    const { tenantId, hash: tokenHash } = invitation;
    try {
      return await withTenant(database, tenantId, async (tx): Promise<Joining> => {
        const found = await tx.invitation.findFirst({
          where: { tokenHash, expiresAt: { gt: new Date() } },
        });
        if (!found) return { result: 'link_invalid' };
        const { name, role } = found;
        const user = await tx.user.create({ data: { ...member, tenantId, name, role } });
        // Two people can open the same link at once. The later one finds nothing to delete.
        const { count } = await tx.invitation.deleteMany({ where: { id: found.id } });
        if (count === 0) throw new LinkUsedError();
        const session = await issueToken(tx, { tenantId, userId: user.id }, randomUUID());
        return { result: 'joined', session };
      });
    } catch (error) {
      if (error instanceof LinkUsedError) return { result: 'link_invalid' };
      if (isDuplicateUser(error)) return { result: 'email_taken' };
      throw error;
    }
  }

  function startSession(identity: Login): Promise<Session> {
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
      if (!(await findLogin(email))) {
        if (!businessName) return { result: 'needs_business_name' };
        const session = await createAccount(businessName, { email, googleId, emailVerified: true });
        if (session) return { result: 'signed_up', session };
      }
      // The email is taken. After a second click, the first one may have just created the account.
      return (await logInByGoogleId(googleId)) ?? { result: 'email_has_password' };
    },

    /** What the page behind an invitation shows. Null for a link that does not work. */
    async getInvitation(token: string): Promise<InvitationInfo | null> {
      const invitation = readInvitationToken(token);
      if (!invitation) return null;
      const { tenantId, hash: tokenHash } = invitation;
      const found = await withTenant(database, tenantId, (tx) =>
        tx.invitation.findFirst({
          where: { tokenHash, expiresAt: { gt: new Date() } },
          include: { tenant: { select: { name: true } } },
        }),
      );
      if (!found || found.role === 'owner') return null;
      return { businessName: found.tenant.name, name: found.name, role: found.role };
    },

    async join({ token, email, password }: JoinInput): Promise<Joining> {
      return join(token, { email, passwordHash: await hashPassword(password) });
    },

    joinWithGoogle: (token: string, { googleId, email }: GoogleIdentity): Promise<Joining> =>
      join(token, { email, googleId, emailVerified: true }),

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
        const { id, email, name, role, emailVerified, googleId, passwordHash } = user;
        return {
          user: {
            id,
            email,
            name,
            role,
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
  { tenantId, userId }: Login,
  sessionId: string,
): Promise<Session> {
  const { role } = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { role: true },
  });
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
  return { tenantId, userId, role, refreshToken };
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
