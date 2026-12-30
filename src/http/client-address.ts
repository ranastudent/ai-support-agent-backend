import { createHmac, randomBytes } from 'node:crypto';
import type { Request } from 'express';

const key = randomBytes(32);

export type ClientAddresses = { connection: string; visitor: string };

/**
 * Who is calling, for rate limits only.
 *
 * `connection` is the address that connected to the hosting provider. `header` names a header
 * that the provider always overwrites, so a caller cannot choose its value.
 *
 * `visitor` differs only for requests forwarded by the frontend site. There `connection` is a
 * changing address of the provider, and X-Forwarded-For ends with
 * "visitor, X, X, connection, edge, internal". A caller that skips the site can forge such a
 * chain and so choose `visitor`, which is why `connection` needs a limit of its own.
 */
export function clientAddresses(req: Request, header?: string): ClientAddresses {
  const connection = (header && req.get(header)) || req.ip || 'unknown';
  const chain = (req.get('x-forwarded-for') ?? '').split(',').map((hop) => hop.trim());
  const i = chain.lastIndexOf(connection);
  const throughSite = i >= 3 && chain[i - 1] === chain[i - 2];
  return { connection, visitor: (throughSite && chain[i - 3]) || connection };
}

/** A short stand-in for an address in logs. It cannot be turned back and changes on restart. */
export function pseudonym(address: string): string {
  return createHmac('sha256', key).update(address).digest('hex').slice(0, 10);
}
