import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

export const CHAT_TOKEN_SECONDS = 24 * 60 * 60;

const ISSUER = 'ai-support-agent';
/** Different from the dashboard, so that neither token works in the place of the other. */
const AUDIENCE = 'widget';
const claimsSchema = z.object({ sub: z.uuid(), tenant: z.uuid() });

export type ChatIdentity = { tenantId: string; conversationId: string };

/** Lets one visitor read and continue one conversation. */
export function createChatTokens(secret: string) {
  const key = new TextEncoder().encode(secret);
  return {
    sign: ({ tenantId, conversationId }: ChatIdentity) =>
      new SignJWT({ tenant: tenantId })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(conversationId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(`${CHAT_TOKEN_SECONDS}s`)
        .sign(key),

    /** Returns null for a token that is forged, expired or malformed. */
    async verify(token: string): Promise<ChatIdentity | null> {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          issuer: ISSUER,
          audience: AUDIENCE,
        });
        const claims = claimsSchema.parse(payload);
        return { conversationId: claims.sub, tenantId: claims.tenant };
      } catch {
        return null;
      }
    },
  };
}

export type ChatTokens = ReturnType<typeof createChatTokens>;
