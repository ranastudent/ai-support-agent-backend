import type { Logger } from 'pino';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Push } from './push.js';
import type { Subscription } from './schemas.js';

const MAX_DEVICES = 10;
const MAX_TEXT = 140;

export type Notice = {
  title: string;
  text: string;
  /** The page of the dashboard to open. */
  path: string;
  /** A newer notice with the same tag takes the place of the older one. */
  tag: string;
  /** Not for the members of the team. */
  onlyOwner?: boolean;
};

/** Tells an owner about something. It never fails, because the work itself is already done. */
export type Notify = (tenantId: string, notice: Notice) => void;

type Dependencies = { database: Database; push: Push; logger: Logger };

export function createNotificationService({ database, push, logger }: Dependencies) {
  async function send(
    tenantId: string,
    { title, text, path, tag, onlyOwner }: Notice,
  ): Promise<void> {
    const devices = await withTenant(database, tenantId, (tx) =>
      tx.pushSubscription.findMany({
        where: onlyOwner ? { user: { role: 'owner' } } : undefined,
      }),
    );
    const letters = [...text];
    const body = letters.length > MAX_TEXT ? `${letters.slice(0, MAX_TEXT).join('')}…` : text;
    const message = JSON.stringify({ title, body, path, tag });
    const results = await Promise.all(
      devices.map(async ({ id, endpoint, p256dh, auth }) => ({
        id,
        result: await push.send({ endpoint, keys: { p256dh, auth } }, message),
      })),
    );
    const gone = results.filter(({ result }) => result === 'gone').map(({ id }) => id);
    const failed = results.filter(({ result }) => result === 'failed').length;
    if (failed > 0) logger.warn({ failed }, 'Some notifications could not be sent');
    if (gone.length === 0) return;
    await withTenant(database, tenantId, (tx) =>
      tx.pushSubscription.deleteMany({ where: { id: { in: gone } } }),
    );
  }

  const notify: Notify = (tenantId, notice) => {
    send(tenantId, notice).catch((err: unknown) =>
      logger.error({ err }, 'Notifications could not be sent'),
    );
  };

  return {
    publicKey: push.publicKey,
    notify,

    /** Turns notifications on for one browser, and shows one at once as a proof. */
    async subscribe(
      { tenantId, userId }: { tenantId: string; userId: string },
      { endpoint, keys }: Subscription,
    ): Promise<void> {
      await withTenant(database, tenantId, async (tx) => {
        await tx.pushSubscription.upsert({
          where: { tenantId_endpoint: { tenantId, endpoint } },
          create: { tenantId, userId, endpoint, ...keys },
          update: { userId, ...keys },
        });
        const old = await tx.pushSubscription.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          skip: MAX_DEVICES,
          select: { id: true },
        });
        await tx.pushSubscription.deleteMany({ where: { id: { in: old.map(({ id }) => id) } } });
      });
      const welcome = JSON.stringify({
        title: 'Notifications are on',
        body: 'You will hear about new tickets and customers who need a person.',
        path: '/dashboard',
        tag: 'welcome',
      });
      await push.send({ endpoint, keys }, welcome);
    },

    async unsubscribe(tenantId: string, endpoint: string): Promise<void> {
      await withTenant(database, tenantId, (tx) =>
        tx.pushSubscription.deleteMany({ where: { endpoint } }),
      );
    },
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
