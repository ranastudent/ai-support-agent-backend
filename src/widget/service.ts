import { randomBytes } from 'node:crypto';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Widget } from '../generated/prisma/client.js';
import type { ChangeWidget, WidgetSettings } from './schemas.js';

export type PublicWidget = {
  tenantId: string;
  businessName: string;
  title: string;
  welcomeMessage: string;
  color: string;
  allowedOrigins: string[];
};

const DEFAULTS = {
  title: 'Ask us anything',
  welcomeMessage: 'Hello! Ask me about our products, prices or policies.',
  color: '#c2136b',
};

export function createWidgetService(database: Database) {
  return {
    /** Creates the widget on the first visit. */
    getSettings(tenantId: string): Promise<WidgetSettings> {
      return withTenant(database, tenantId, async (tx) => {
        const publicKey = `w_${randomBytes(18).toString('base64url')}`;
        await tx.widget.createMany({
          data: [{ tenantId, publicKey, ...DEFAULTS }],
          skipDuplicates: true,
        });
        return toSettings(await tx.widget.findUniqueOrThrow({ where: { tenantId } }));
      });
    },

    async changeSettings(tenantId: string, change: ChangeWidget): Promise<WidgetSettings> {
      await this.getSettings(tenantId);
      return withTenant(database, tenantId, async (tx) =>
        toSettings(await tx.widget.update({ where: { tenantId }, data: change })),
      );
    },

    /** The visitor is not logged in, so the public key decides which business it is. */
    async findByKey(key: string): Promise<PublicWidget | null> {
      const [widget] = await database.$queryRaw<PublicWidget[]>`
        SELECT tenant_id AS "tenantId", business_name AS "businessName", title,
          welcome_message AS "welcomeMessage", color, allowed_origins AS "allowedOrigins"
        FROM find_widget(${key})`;
      return widget ?? null;
    },
  };
}

export type WidgetService = ReturnType<typeof createWidgetService>;

function toSettings(widget: Widget): WidgetSettings {
  const { publicKey, title, welcomeMessage, color, allowedOrigins } = widget;
  return { publicKey, title, welcomeMessage, color, allowedOrigins };
}
