import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { createGoogleVerifier } from '../src/auth/google.js';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';

/** Signs ID tokens like Google does, with a key made for the test run. */
export async function createFakeGoogle() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const kid = 'test-key';
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid }] });

  return {
    verifyGoogle: createGoogleVerifier(CLIENT_ID, keys),
    /** `claims` replaces parts of a valid token. */
    sign: (claims: JWTPayload = {}, key: Parameters<SignJWT['sign']>[0] = privateKey) => {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: '1234567890',
        email: 'owner@shop.com',
        email_verified: true,
        iat: now,
        exp: now + 3600,
        ...claims,
      })
        .setProtectedHeader({ alg: 'RS256', kid })
        .sign(key);
    },
  };
}
