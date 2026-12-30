import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { TicketStatus } from '../generated/prisma/client.js';
import { HttpError } from '../http/errors.js';
import type { TicketList } from './schemas.js';

const PAGE_SIZE = 30;

/** Short enough to read out on the phone. */
export const toReference = (ticketId: string) => ticketId.slice(0, 8).toUpperCase();

/** What the owner does with tickets. The chat service creates them. */
export function createTicketService(database: Database) {
  return {
    list(
      tenantId: string,
      { status, before }: { status?: TicketStatus; before?: string },
    ): Promise<TicketList> {
      return withTenant(database, tenantId, async (tx) => {
        const rows = await tx.ticket.findMany({
          where: { status, createdAt: before ? { lt: new Date(before) } : undefined },
          orderBy: { createdAt: 'desc' },
          take: PAGE_SIZE + 1,
        });
        return {
          tickets: rows
            .slice(0, PAGE_SIZE)
            .map(({ id, conversationId, message, contact, status, createdAt }) => ({
              id,
              reference: toReference(id),
              conversationId,
              message,
              contact,
              status,
              createdAt: createdAt.toISOString(),
            })),
          open: await tx.ticket.count({ where: { status: 'open' } }),
          hasMore: rows.length > PAGE_SIZE,
        };
      });
    },

    async changeStatus(tenantId: string, id: string, status: TicketStatus): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.ticket.updateMany({ where: { id }, data: { status } }),
      );
      if (count === 0) throw new HttpError(404, 'ticket_not_found', 'This ticket does not exist.');
    },
  };
}

export type TicketService = ReturnType<typeof createTicketService>;
