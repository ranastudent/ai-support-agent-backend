import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

export const ACCESS_TOKEN_SECONDS = 15 * 60;
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;

const ISSUER = 'ai-support-agent';
const AUDIENCE = 'dashboard';
const claimsSchema = z.object({ sub: z.uuid(), tenant: z.uuid() });

export type Identity = { userId: string; tenantId: string };

/** Short-lived proof of login. It is checked without a database query. */
export function createAccessTokens(secret: string) {
  const key = new TextEncoder().encode(secret);
  return {
    sign: ({ userId, tenantId }: Identity) =>
      new SignJWT({ tenant: tenantId })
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
        return { userId: claims.sub, tenantId: claims.tenant };
      } catch {
        return null;
      }
    },
  };
}

export type AccessTokens = ReturnType<typeof createAccessTokens>;

const REFRESH_TOKEN = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.[\w-]{43}$/;

/**
 * The tenant id in front tells the server which tenant to look in. It proves nothing:
 * with a changed id, the hash of the token is simply not found there.
 */
export function createRefreshToken(tenantId: string): string {
  return `${tenantId}.${randomBytes(32).toString('base64url')}`;
}

export function readRefreshToken(token: string): { tenantId: string; hash: string } | null {
  const tenantId = REFRESH_TOKEN.exec(token)?.[1];
  return tenantId ? { tenantId, hash: hashRefreshToken(token) } : null;
}

/** The token is long and random, so a fast hash is enough. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
