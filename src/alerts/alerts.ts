import type { Logger } from 'pino';
import type { Database } from '../db/client.js';
import type { Notify } from '../notifications/service.js';

/** One broken part of the app can fail many times a minute. */
const QUIET_MS = 10 * 60_000;

export type Failure = { method: string; path: string };
/** Tells the developer that the server failed. It never fails itself. */
export type ReportFailure = (failure: Failure) => void;

type Dependencies = {
  database: Pick<Database, '$queryRaw'>;
  notify: Notify;
  logger: Logger;
  /** The account whose devices get the alerts. Without it, there are none. */
  email?: string;
};

/** Sends server errors as notifications to the devices of one account. */
export function createFailureReporter({
  database,
  notify,
  logger,
  email,
}: Dependencies): ReportFailure {
  let quietUntil = 0;
  let missed = 0;

  async function send(address: string, { method, path }: Failure, more: number): Promise<void> {
    const [account] = await database.$queryRaw<
      { tenant_id: string }[]
    >`SELECT tenant_id FROM find_login(${address})`;
    if (!account) {
      logger.warn('ALERT_EMAIL is not the email of an account');
      return;
    }
    notify(account.tenant_id, {
      title: 'The server had an error',
      // The details are only in the log, because they can hold private data.
      text: `${method} ${path}${more > 0 ? `, and ${more} more since the last alert` : ''}`,
      path: '/dashboard',
      tag: 'server-error',
      onlyOwner: true,
    });
  }

  return (failure) => {
    if (!email) return;
    if (Date.now() < quietUntil) {
      missed += 1;
      return;
    }
    quietUntil = Date.now() + QUIET_MS;
    const more = missed;
    missed = 0;
    send(email, failure, more).catch((err: unknown) =>
      logger.error({ err }, 'An alert could not be sent'),
    );
  };
}
