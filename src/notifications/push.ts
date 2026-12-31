import { createECDH, hkdfSync } from 'node:crypto';
import { sendNotification } from 'web-push';
import type { Subscription } from './schemas.js';

const TIMEOUT_MS = 10_000;
/** After a day, the push service forgets a message for a phone that was off. */
const KEEP_SECONDS = 24 * 60 * 60;

/** `gone` means that the browser does not want messages any more. */
export type PushResult = 'sent' | 'gone' | 'failed';
export type Push = {
  publicKey: string;
  send(subscription: Subscription, text: string): Promise<PushResult>;
};

/**
 * Sends encrypted messages to browsers. The key comes from the secret of the server. When that
 * changes, the owners must turn notifications on again. `contact` tells the push services whose
 * messages these are.
 */
export function createPush(serverSecret: string, contact: string): Push {
  const privateKey = Buffer.from(hkdfSync('sha256', serverSecret, '', 'notifications:vapid', 32));
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(privateKey);
  const publicKey = pair.getPublicKey('base64url');
  const vapidDetails = {
    subject: contact,
    publicKey,
    privateKey: privateKey.toString('base64url'),
  };

  return {
    publicKey,
    async send(subscription, text) {
      try {
        await sendNotification(subscription, text, {
          vapidDetails,
          TTL: KEEP_SECONDS,
          urgency: 'high',
          timeout: TIMEOUT_MS,
        });
        return 'sent';
      } catch (error) {
        const status = (error as { statusCode?: unknown }).statusCode;
        // 403 means that the browser subscribed with an earlier key.
        return status === 404 || status === 410 || status === 403 ? 'gone' : 'failed';
      }
    },
  };
}
