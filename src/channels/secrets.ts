import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Protects the keys of bots and Pages. All keys come from one secret of the server. When that
 * changes, the owners must connect their channels again.
 */
export function createChannelSecrets(serverSecret: string) {
  const derive = (purpose: string) =>
    Buffer.from(hkdfSync('sha256', serverSecret, '', `channels:${purpose}`, 32));
  const encryptionKey = derive('encryption');
  const signingKey = derive('signing');
  const sign = (text: string) => createHmac('sha256', signingKey).update(text).digest('base64url');

  return {
    /** The id of the connection is part of the seal, so a value cannot be moved to another row. */
    encrypt(connectionId: string, text: string): string {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv).setAAD(
        Buffer.from(connectionId),
      );
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
    },
    decrypt(connectionId: string, sealed: string): string {
      const bytes = Buffer.from(sealed, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey, bytes.subarray(0, IV_BYTES), {
        authTagLength: TAG_BYTES,
      })
        .setAAD(Buffer.from(connectionId))
        .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const body = bytes.subarray(IV_BYTES + TAG_BYTES);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    },
    /** Only the channel and this server know it. */
    webhookSecret: (connectionId: string) => sign(`webhook:${connectionId}`),
    /** Part of the link that the owner gives to testers. */
    inviteCode: (connectionId: string) => sign(`invite:${connectionId}`).slice(0, 16),
  };
}

export type ChannelSecrets = ReturnType<typeof createChannelSecrets>;

/** Takes the same time for every wrong value, so nobody can guess it letter by letter. */
export function isSameSecret(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}
