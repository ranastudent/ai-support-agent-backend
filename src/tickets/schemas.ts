import { z } from 'zod';

const status = z.enum(['open', 'closed']);

export const ticketSchema = z.object({
  id: z.uuid(),
  reference: z.string().describe('The short number that the customer also sees'),
  conversationId: z.uuid(),
  message: z.string(),
  contact: z.string(),
  status,
  createdAt: z.iso.datetime(),
});

export const ticketListSchema = z.object({
  tickets: z.array(ticketSchema),
  open: z.number().int().describe('How many tickets are open'),
  hasMore: z.boolean(),
});

export const listTicketsSchema = z.object({
  status: status.optional(),
  /** The `createdAt` of the last ticket that is already shown. */
  before: z.iso.datetime().optional(),
});

export const changeTicketSchema = z.object({ status });

export type TicketList = z.output<typeof ticketListSchema>;
