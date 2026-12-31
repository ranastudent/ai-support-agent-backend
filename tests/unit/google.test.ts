import { generateKeyPair, SignJWT, UnsecuredJWT } from 'jose';
import type { Logger } from 'pino';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createGoogleVerifier, type VerifyGoogle } from '../../src/auth/google.js';
import type { AuthService } from '../../src/auth/service.js';
import { createLogger } from '../../src/lib/logger.js';
import { accessTokens, buildApp, DASHBOARD } from '../build-app.js';
import { createFakeGoogle } from '../fake-google.js';

const { sign, verifyGoogle } = await createFakeGoogle();

describe('createGoogleVerifier', () => {
  it('returns the Google account, with the email in lower case', async () => {
    const expected = { googleId: '1234567890', email: 'owner@shop.com' };
    expect(await verifyGoogle(await sign({ email: 'Owner@Shop.com' }))).toEqual(expected);
    expect(await verifyGoogle(await sign({ iss: 'accounts.google.com' }))).toEqual(expected);
  });

  it.each([
    ['for another site', { aud: 'other-client.apps.googleusercontent.com' }],
    ['from another issuer', { iss: 'https://accounts.google.com.evil.example' }],
    ['that has expired', { exp: Math.floor(Date.now() / 1000) - 60 }],
    ['that never expires', { exp: undefined }],
    ['with an unverified email', { email_verified: false }],
    ['with "true" as text', { email_verified: 'true' }],
    ['without an email', { email: undefined }],
    ['without an account id', { sub: undefined }],
  ])('refuses a token %s', async (_name, claims) => {
    expect(await verifyGoogle(await sign(claims))).toBeNull();
  });

  it('refuses a token that Google did not sign', async () => {
    const stranger = await generateKeyPair('RS256');
    const claims = { email: 'owner@shop.com', email_verified: true };
    const withSecret = new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .sign(new TextEncoder().encode('a-secret-chosen-by-the-attacker!'));
    const forged = [
      await sign({}, stranger.privateKey),
      await withSecret,
      new UnsecuredJWT(claims).encode(),
      'not a token',
    ];
    for (const token of forged) expect(await verifyGoogle(token)).toBeNull();
  });

  it("does not call a token invalid when Google's keys cannot be fetched", async () => {
    const offline = createGoogleVerifier('any', () => Promise.reject(new TypeError('offline')));
    await expect(offline(await sign())).rejects.toThrow('offline');
  });
});

describe('Google routes', () => {
  const identity = {
    userId: crypto.randomUUID(),
    tenantId: crypto.randomUUID(),
    role: 'owner' as const,
  };
  const session = { ...identity, refreshToken: 'refresh' };

  function setUp(
    service: Partial<AuthService>,
    { verify, logger }: { verify?: VerifyGoogle | null; logger?: Logger } = {},
  ) {
    const app = buildApp({
      ...(logger && { logger }),
      auth: {
        service: service as AuthService,
        accessTokens,
        verifyGoogle: verify === null ? undefined : (verify ?? verifyGoogle),
        secureCookies: true,
      },
    });
    return {
      logIn: (body: object, origin = DASHBOARD) =>
        request(app).post('/api/v1/auth/google').set('Origin', origin).send(body),
      link: async (body: object) =>
        request(app)
          .post('/api/v1/auth/google/link')
          .set('Authorization', `Bearer ${await accessTokens.sign(identity)}`)
          .send(body),
      linkAsGuest: (body: object) => request(app).post('/api/v1/auth/google/link').send(body),
    };
  }

  it('says so when Google is not set up', async () => {
    const { logIn, link } = setUp({}, { verify: null });
    const credential = await sign();
    for (const reply of [await logIn({ credential }), await link({ credential })]) {
      expect(reply.status).toBe(503);
      expect(reply.body).toMatchObject({ error: { code: 'google_unavailable' } });
    }
  });

  it.each([
    ['logged_in', 200],
    ['signed_up', 201],
  ] as const)('starts a session when the result is %s', async (result, status) => {
    const { logIn } = setUp({ logInWithGoogle: () => Promise.resolve({ result, session }) });
    const reply = await logIn({ credential: await sign() });
    expect(reply.status).toBe(status);
    expect(reply.headers['set-cookie']?.[0]).toMatch(/^refresh_token=refresh;.*HttpOnly/);
    expect(reply.headers['cache-control']).toBe('no-store');
  });

  it.each([
    ['needs_business_name', 404, 'google_account_new'],
    ['email_has_password', 409, 'email_has_password'],
  ] as const)('explains the result %s', async (result, status, code) => {
    const { logIn } = setUp({ logInWithGoogle: () => Promise.resolve({ result }) });
    const reply = await logIn({ credential: await sign() });
    expect(reply.status).toBe(status);
    expect(reply.body).toMatchObject({ error: { code } });
    expect(reply.headers['set-cookie']).toBeUndefined();
  });

  it.each([
    ['no_account', 401, 'not_logged_in'],
    ['email_differs', 409, 'google_email_differs'],
    ['has_other_google', 409, 'google_already_connected'],
    ['google_in_use', 409, 'google_in_use'],
  ] as const)('explains the link result %s', async (result, status, code) => {
    const { link } = setUp({ linkGoogle: () => Promise.resolve(result) });
    const reply = await link({ credential: await sign() });
    expect(reply.status).toBe(status);
    expect(reply.body).toMatchObject({ error: { code } });
  });

  it('links only the logged-in account', async () => {
    const linkGoogle = vi.fn(() => Promise.resolve('linked' as const));
    const { link, linkAsGuest } = setUp({ linkGoogle });
    const credential = await sign();
    expect((await linkAsGuest({ credential })).status).toBe(401);
    expect(linkGoogle).not.toHaveBeenCalled();
    expect((await link({ credential })).status).toBe(204);
    expect(linkGoogle).toHaveBeenCalledWith(identity, {
      googleId: '1234567890',
      email: 'owner@shop.com',
    });
  });

  it('refuses a bad credential, an empty business name and another website', async () => {
    const { logIn, link } = setUp({});
    const invalid = { error: { code: 'google_login_invalid' } };
    for (const reply of [await logIn({ credential: 'x' }), await link({ credential: 'x' })]) {
      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject(invalid);
    }
    expect((await logIn({})).body).toMatchObject({ error: { code: 'invalid_input' } });
    const unnamed = await logIn({ credential: await sign(), businessName: ' ' });
    expect(unnamed.body).toMatchObject({
      error: { fields: { businessName: 'Enter the name of your business.' } },
    });
    expect((await logIn({ credential: 'x' }, 'https://evil.example.com')).status).toBe(403);
  });

  it('counts attempts per visitor', async () => {
    const { logIn, link } = setUp({});
    for (let i = 0; i < 30; i++) expect((await logIn({ credential: 'x' })).status).toBe(400);
    expect((await logIn({ credential: 'x' })).status).toBe(429);
    expect((await link({ credential: 'x' })).status).toBe(429);
  });

  it('logs neither the credential nor who it belongs to', async () => {
    let logs = '';
    const logger = createLogger({
      level: 'info',
      destination: { write: (line) => void (logs += line) },
    });
    const failing = () => Promise.reject(new Error('database is down'));
    const { logIn } = setUp({ logInWithGoogle: failing }, { logger });
    const credential = await sign();
    expect((await logIn({ credential })).status).toBe(500);
    expect(logs).toContain('database is down');
    expect(logs).not.toContain(credential.split('.')[1]);
    expect(logs).not.toMatch(/owner@|1234567890/);
  });

  it('answers 500 when the keys of Google cannot be fetched', async () => {
    const offline = createGoogleVerifier('any', () => Promise.reject(new TypeError('offline')));
    const reply = await setUp({}, { verify: offline }).logIn({ credential: await sign() });
    expect(reply.status).toBe(500);
  });
});
