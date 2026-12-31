import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { roleSchema, type Role } from './roles.js';

export const ACCESS_TOKEN_SECONDS = 15 * 60;
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;

const ISSUER = 'ai-support-agent';
const AUDIENCE = 'dashboard';
const claimsSchema = z.object({ sub: z.uuid(), tenant: z.uuid(), role: roleSchema });

export type Identity = { userId: string; tenantId: string; role: Role };

/**
 * Short-lived proof of login. It is checked without a database query, so a member who gets another
 * role or is removed would keep the old rights until it expires. `forget` ends that at once.
 */
export function createAccessTokens(secret: string) {
  const key = new TextEncoder().encode(secret);
  /** The role that a member has now, or null after the removal. In memory, for one server. */
  const changed = new Map<string, { role: Role | null; until: number }>();

  function isOutdated({ userId, role }: Identity): boolean {
    const change = changed.get(userId);
    return change !== undefined && change.until > Date.now() && change.role !== role;
  }

  return {
    /** Refuses the tokens of this member that were made for another role. */
    forget(userId: string, role: Role | null): void {
      for (const [id, { until }] of changed) if (until <= Date.now()) changed.delete(id);
      changed.set(userId, { role, until: Date.now() + ACCESS_TOKEN_SECONDS * 1000 });
    },

    sign: ({ userId, tenantId, role }: Identity) =>
      new SignJWT({ tenant: tenantId, role })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(userId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(`${ACCESS_TOKEN_SECONDS}s`)
        .sign(key),

    /** Returns null for a token that is forged, expired or malformed. */
    async verify(token: string): Promise<Identity | null> {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          issuer: ISSUER,
          audience: AUDIENCE,
        });
        const claims = claimsSchema.parse(payload);
        const identity = { userId: claims.sub, tenantId: claims.tenant, role: claims.role };
        return isOutdated(identity) ? null : identity;
      } catch {
        return null;
      }
    },
  };
}

export type AccessTokens = ReturnType<typeof createAccessTokens>;

const REFRESH_TOKEN = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.[\w-]{43}$/;

/**
 * For a refresh token and an invitation. The tenant id in front tells the server which tenant to look in. It proves nothing:
 * with a changed id, the hash of the token is simply not found there.
 */
export function createRefreshToken(tenantId: string): string {
  return `${tenantId}.${randomBytes(32).toString('base64url')}`;
}

export function readRefreshToken(token: string): { tenantId: string; hash: string } | null {
  const tenantId = REFRESH_TOKEN.exec(token)?.[1];
  return tenantId ? { tenantId, hash: hashRefreshToken(token) } : null;
}

export const createInvitationToken = createRefreshToken;
export const readInvitationToken = readRefreshToken;

/** The token is long and random, so a fast hash is enough. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
