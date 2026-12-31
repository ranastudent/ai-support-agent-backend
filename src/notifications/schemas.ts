import { z } from 'zod';

/** The server calls the address, so it must belong to the push service of a known browser. */
const PUSH_SERVICES = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
];

function isPushService(address: string): boolean {
  const { protocol, hostname, port } = new URL(address);
  if (protocol !== 'https:' || port !== '') return false;
  return PUSH_SERVICES.some((name) =>
    name.startsWith('.') ? hostname.endsWith(name) : hostname === name,
  );
}

const endpoint = z
  .url('This is not an address.')
  .max(1000)
  .refine((address) => URL.canParse(address) && isPushService(address), {
    error: 'This browser is not supported.',
  });
const key = (bytes: number) =>
  z
    .string()
    .max(200)
    .refine((text) => Buffer.from(text, 'base64url').length === bytes, 'This key is wrong.');

export const notificationKeySchema = z.object({
  publicKey: z.string().describe('The `applicationServerKey` for the browser'),
});

/** What `PushSubscription.toJSON()` gives in a browser. */
export const subscribeSchema = z.object({
  endpoint,
  keys: z.object({ p256dh: key(65), auth: key(16) }),
});

export const unsubscribeSchema = z.object({ endpoint });

export type Subscription = z.output<typeof subscribeSchema>;
