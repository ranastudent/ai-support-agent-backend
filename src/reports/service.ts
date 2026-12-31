import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Report } from './schemas.js';

const DAY_MS = 24 * 60 * 60_000;
const DAYS = 30;
const POOR_SHOWN = 10;

type PeriodRow = Report['current'] & { recent: boolean };
type HourRow = { hour: number; messages: number };

/** How well the agent works for one business. Everything is counted when the owner asks. */
export function createReportService(database: Database) {
  return {
    get(tenantId: string, timeZone: string): Promise<Report> {
      const now = Date.now();
      const middle = new Date(now - DAYS * DAY_MS);
      const start = new Date(now - 2 * DAYS * DAY_MS);
      return withTenant(database, tenantId, async (tx) => {
        const periods = await tx.$queryRaw<PeriodRow[]>`
          SELECT c.created_at >= ${middle} AS recent,
            count(*)::int AS conversations,
            count(*) FILTER (WHERE t.count = 0 AND NOT EXISTS (
              SELECT FROM messages m
              WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id
                AND (m.outcome = 'handover' OR m.role = 'team')
            ))::int AS "withoutPerson",
            coalesce(sum(t.count), 0)::int AS tickets,
            count(c.rating)::int AS ratings,
            avg(c.rating)::float8 AS "averageRating"
          FROM conversations c
          CROSS JOIN LATERAL (
            SELECT count(*) AS count FROM tickets t
            WHERE t.tenant_id = c.tenant_id AND t.conversation_id = c.id
          ) t
          WHERE c.created_at >= ${start} AND EXISTS (
            SELECT FROM messages m
            WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.role = 'customer'
          )
          GROUP BY recent`;
        const recent = { createdAt: { gte: middle } };
        const stars = await tx.conversation.groupBy({
          by: ['rating'],
          where: { ...recent, rating: { not: null } },
          _count: true,
        });
        const channels = await tx.conversation.groupBy({
          by: ['channel'],
          where: { ...recent, messages: { some: { role: 'customer' } } },
          _count: true,
          orderBy: { channel: 'asc' },
        });
        const hours = await tx.$queryRaw<HourRow[]>`
          SELECT extract(hour FROM created_at AT TIME ZONE ${timeZone})::int AS hour,
            count(*)::int AS messages
          FROM messages WHERE role = 'customer' AND created_at >= ${middle} GROUP BY 1`;
        const poor = await tx.conversation.findMany({
          where: { rating: { lte: 3 }, ratedAt: { gte: middle } },
          orderBy: { ratedAt: 'desc' },
          take: POOR_SHOWN,
        });

        const period = (isRecent: boolean): Report['current'] => {
          const row = periods.find(({ recent }) => recent === isRecent);
          return {
            conversations: row?.conversations ?? 0,
            withoutPerson: row?.withoutPerson ?? 0,
            tickets: row?.tickets ?? 0,
            ratings: row?.ratings ?? 0,
            averageRating: row?.averageRating ?? null,
          };
        };
        return {
          current: period(true),
          previous: period(false),
          stars: [1, 2, 3, 4, 5].map(
            (value) => stars.find(({ rating }) => rating === value)?._count ?? 0,
          ),
          hours: Array.from(
            { length: 24 },
            (_, index) => hours.find(({ hour }) => hour === index)?.messages ?? 0,
          ),
          channels: channels.map(({ channel, _count }) => ({ channel, conversations: _count })),
          poor: poor.map(({ id, rating, ratingComment, ratedAt, createdAt }) => ({
            conversationId: id,
            stars: rating ?? 0,
            comment: ratingComment,
            ratedAt: (ratedAt ?? createdAt).toISOString(),
          })),
        };
      });
    },
  };
}

export type ReportService = ReturnType<typeof createReportService>;
