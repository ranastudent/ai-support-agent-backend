import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const DATABASE_URL = 'postgresql://app:hunter2-secret@localhost:5432/app';
const JWT_SECRET = 'jwt-secret-'.repeat(4);
const REQUIRED = { DATABASE_URL, JWT_SECRET };

describe('loadEnv', () => {
  it('fills in defaults', () => {
    const env = loadEnv({ ...REQUIRED });
    expect(env).toMatchObject({ NODE_ENV: 'development', PORT: 4000 });
  });

  it('names a missing variable', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL: is required/);
  });

  it('does not print the value of a wrong variable', () => {
    const load = () =>
      loadEnv({ ...REQUIRED, DATABASE_URL: 'mysql://app:hunter2-secret@localhost/app' });
    expect(load).toThrow(/DATABASE_URL: must start with/);
    expect(load).not.toThrow(/hunter2-secret/);
  });

  it('refuses a short JWT_SECRET without printing it', () => {
    const load = () => loadEnv({ ...REQUIRED, JWT_SECRET: 'too-short' });
    expect(load).toThrow(/JWT_SECRET: must have at least 32/);
    expect(load).not.toThrow(/too-short/);
  });

  it.each(['REDIS_URL', 'GOOGLE_CLIENT_ID', 'GEMINI_API_KEY'] as const)(
    'treats a missing or empty %s as not set',
    (name) => {
      expect(loadEnv({ ...REQUIRED })[name]).toBeUndefined();
      expect(loadEnv({ ...REQUIRED, [name]: '' })[name]).toBeUndefined();
    },
  );

  it('refuses the fake AI provider in production', () => {
    const load = (NODE_ENV: string) => loadEnv({ ...REQUIRED, NODE_ENV, AI_PROVIDER: 'fake' });
    expect(load('development').AI_PROVIDER).toBe('fake');
    expect(() => load('production')).toThrow(/AI_PROVIDER: must not be "fake"/);
  });

  it('splits CORS_ORIGINS and removes trailing slashes', () => {
    const env = loadEnv({ ...REQUIRED, CORS_ORIGINS: 'https://a.com/, https://b.com' });
    expect(env.CORS_ORIGINS).toEqual(['https://a.com', 'https://b.com']);
  });
});
