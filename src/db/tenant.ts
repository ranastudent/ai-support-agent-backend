import type { Prisma } from '../generated/prisma/client.js';
import type { Database } from './client.js';

export type TenantTransaction = Prisma.TransactionClient;

/**
 * Runs `work` with the database limited to one tenant's rows. Row-level security
 * enforces it, so a query that forgets its tenant filter still cannot see others.
 * Outside this function every tenant table looks empty.
 *
 * `tenantId` must come from a verified login, never from a request body.
 */
export function withTenant<T>(
  database: Database,
  tenantId: string,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return database.$transaction(async (tx) => {
    // `true` limits the setting to this transaction, so a pooled connection cannot leak it.
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return work(tx);
  });
}
