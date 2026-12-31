import { verifyPassword } from '../auth/password.js';
import type { Identity } from '../auth/tokens.js';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import { exportBusiness } from './export.js';
import type { DeleteBusinessInput } from './schemas.js';

type Deletion = 'deleted' | 'no_account' | 'wrong_name' | 'wrong_password';

/** `disconnectChannels` tells Telegram and Facebook to send no more messages of this business. */
export function createBusinessService(
  database: Database,
  disconnectChannels: (tenantId: string) => Promise<void>,
) {
  return {
    export: (tenantId: string) => exportBusiness(database, tenantId),

    /** Deletes the business with everything that belongs to it. There is no way back. */
    async delete(
      { tenantId, userId }: Identity,
      { businessName, password = '' }: DeleteBusinessInput,
    ): Promise<Deletion> {
      const user = await withTenant(database, tenantId, (tx) =>
        tx.user.findUnique({ where: { id: userId }, include: { tenant: true } }),
      );
      if (!user) return 'no_account';
      if (user.tenant.name.trim() !== businessName) return 'wrong_name';
      if (user.passwordHash && !(await verifyPassword(password, user.passwordHash))) {
        return 'wrong_password';
      }
      await disconnectChannels(tenantId);
      await withTenant(database, tenantId, (tx) =>
        tx.tenant.deleteMany({ where: { id: tenantId } }),
      );
      return 'deleted';
    },
  };
}

export type BusinessService = ReturnType<typeof createBusinessService>;
