import { createECDH, randomBytes } from 'node:crypto';
import { createServer } from 'node:https';
import { describe, expect, it, vi } from 'vitest';
import { createPush } from '../../src/notifications/push.js';
import { subscribeSchema } from '../../src/notifications/schemas.js';

const SECRET = 'a-secret-used-only-inside-the-tests';
const browser = createECDH('prime256v1');
const keys = {
  p256dh: browser.generateKeys('base64url'),
  auth: randomBytes(16).toString('base64url'),
};

describe('a subscription', () => {
  const accepts = (endpoint: string) => subscribeSchema.safeParse({ endpoint, keys }).success;

  it('must belong to the push service of a browser', () => {
    expect(accepts('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(accepts('https://web.push.apple.com/abc')).toBe(true);
    expect(accepts('https://wns2-sg2p.notify.windows.com/w/?token=x')).toBe(true);
    // The server must not call addresses inside its own network, or other websites.
    for (const address of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evilpush.apple.com.example/x',
      'https://user@localhost/x',
      'https://169.254.169.254/latest',
      'not an address',
    ]) {
      expect(accepts(address)).toBe(false);
    }
  });

  it('must have keys of the right size', () => {
    const endpoint = 'https://fcm.googleapis.com/x';
    for (const wrong of [{ ...keys, auth: 'short' }, { ...keys, p256dh: 'x' }, {}]) {
      expect(subscribeSchema.safeParse({ endpoint, keys: wrong }).success).toBe(false);
    }
  });
});

describe('push', () => {
  it('keeps its key as long as the secret of the server stays', () => {
    const { publicKey } = createPush(SECRET, 'https://example.com');
    expect(Buffer.from(publicKey, 'base64url')).toHaveLength(65);
    expect(createPush(SECRET, 'https://example.com').publicKey).toBe(publicKey);
    expect(createPush(`${SECRET}!`, 'https://example.com').publicKey).not.toBe(publicKey);
  });

  it('reports a service that cannot be reached as a failure, not as an ended subscription', async () => {
    const push = createPush(SECRET, 'https://example.com');
    // Nothing listens on this port once the server is closed.
    const server = createServer().listen(0, '127.0.0.1');
    await vi.waitFor(() => expect(server.listening).toBe(true));
    const { port } = server.address() as { port: number };
    await new Promise((resolve) => server.close(resolve));
    expect(await push.send({ endpoint: `https://127.0.0.1:${port}/x`, keys }, 'Hi')).toBe('failed');
  });
});
