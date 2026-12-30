import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/lib/logger.js';

function captureLogs(secrets: string[] = []) {
  let output = '';
  const logger = createLogger({
    level: 'info',
    secrets,
    destination: { write: (line) => void (output += line) },
  });
  return { logger, read: () => output };
}

describe('createLogger', () => {
  it('hides secret fields by name, including nested ones', () => {
    const { logger, read } = captureLogs();
    logger.info({ password: 'pw-12345', user: { refreshToken: 'rt-12345' } }, 'signup');
    logger.info({ req: { headers: { authorization: 'Bearer at-12345' } } }, 'request');
    expect(read()).toContain('signup');
    expect(read()).not.toMatch(/12345/);
  });

  it('hides a known secret inside a message or an error', () => {
    const { logger, read } = captureLogs(['sk-very-secret-key']);
    logger.info('calling with sk-very-secret-key');
    logger.error({ err: new Error('rejected sk-very-secret-key') }, 'failed');
    expect(read()).toContain('failed');
    expect(read()).not.toContain('sk-very-secret-key');
  });

  it('hides the password in any connection string', () => {
    const { logger, read } = captureLogs();
    logger.error(new Error('cannot reach postgresql://app:hunter2@db.example.com/app'));
    expect(read()).toContain('db.example.com');
    expect(read()).not.toContain('hunter2');
  });
});
