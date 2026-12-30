import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const DATABASE_URL = 'postgresql://app:hunter2-secret@localhost:5432/app';

describe('loadEnv', () => {
  it('fills in defaults', () => {
    const env = loadEnv({ DATABASE_URL });
    expect(env).toMatchObject({ NODE_ENV: 'development', PORT: 4000 });
  });

  it('names a missing variable', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL: is required/);
  });

  it('does not print the value of a wrong variable', () => {
    const load = () => loadEnv({ DATABASE_URL: 'mysql://app:hunter2-secret@localhost/app' });
    expect(load).toThrow(/DATABASE_URL: must start with/);
    expect(load).not.toThrow(/hunter2-secret/);
  });

  it('treats a missing or empty REDIS_URL as not set', () => {
    expect(loadEnv({ DATABASE_URL }).REDIS_URL).toBeUndefined();
    expect(loadEnv({ DATABASE_URL, REDIS_URL: '' }).REDIS_URL).toBeUndefined();
  });

  it('splits CORS_ORIGINS and removes trailing slashes', () => {
    const env = loadEnv({ DATABASE_URL, CORS_ORIGINS: 'https://a.com/, https://b.com' });
    expect(env.CORS_ORIGINS).toEqual(['https://a.com', 'https://b.com']);
  });
});
