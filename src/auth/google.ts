import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { emailSchema } from './schemas.js';

const KEYS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');

const claimsSchema = z.object({
  sub: z.string().min(1),
  email: emailSchema,
  email_verified: z.literal(true),
});

/** `googleId` never changes. The email of a Google account can. */
export type GoogleIdentity = { googleId: string; email: string };

/** Everything else, such as failing to fetch Google's keys, is not the visitor's fault. */
const TOKEN_ERRORS = [
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
  errors.JWKSMultipleMatchingKeys,
  errors.JWKSNoMatchingKey,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWTClaimValidationFailed,
  errors.JWTExpired,
  errors.JWTInvalid,
];

/** Checks the ID tokens that the Google button gives to the browser. */
export function createGoogleVerifier(
  clientId: string,
  keys: JWTVerifyGetKey = createRemoteJWKSet(KEYS_URL),
) {
  /** Returns null for a token that is forged, expired, for another site or not verified. */
  return async function verifyGoogle(credential: string): Promise<GoogleIdentity | null> {
    try {
      const { payload } = await jwtVerify(credential, keys, {
        algorithms: ['RS256'],
        audience: clientId,
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        requiredClaims: ['exp'],
      });
      const claims = claimsSchema.safeParse(payload);
      return claims.success ? { googleId: claims.data.sub, email: claims.data.email } : null;
    } catch (error) {
      if (TOKEN_ERRORS.some((type) => error instanceof type)) return null;
      throw error;
    }
  };
}

export type VerifyGoogle = ReturnType<typeof createGoogleVerifier>;
