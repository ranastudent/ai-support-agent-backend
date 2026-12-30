import { createHmac, randomBytes } from 'node:crypto';
import type { Request } from 'express';

const key = randomBytes(32);

/**
 * The visitor's address, for rate limits only. `header` names a header that the hosting
 * provider always overwrites, so a visitor cannot choose its value.
 */
export function clientAddress(req: Request, header?: string): string {
  return (header && req.get(header)) || req.ip || 'unknown';
}

/** A short stand-in for an address in logs. It cannot be turned back and changes on restart. */
export function pseudonym(address: string): string {
  return createHmac('sha256', key).update(address).digest('hex').slice(0, 10);
}
