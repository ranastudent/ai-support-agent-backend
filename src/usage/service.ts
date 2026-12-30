import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import { addDays, toDay, today } from '../lib/dates.js';
import type { Usage } from './schemas.js';

const DAYS = 14;

export function createUsageService(database: Database) {
  return {
    get(tenantId: string): Promise<Usage> {
      const last = today();
      const first = addDays(last, 1 - DAYS);
      return withTenant(database, tenantId, async (tx) => {
        const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
        const rows = await tx.usageDaily.findMany({ where: { date: { gte: first } } });
        const [replies] = await tx.$queryRaw<[Usage['replies']]>`
          SELECT count(*) FILTER (WHERE outcome = 'answered')::int AS answered,
            count(*) FILTER (WHERE outcome = 'conversation')::int AS conversation,
            count(*) FILTER (WHERE outcome = 'handover')::int AS handover,
            (percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms))::int AS "medianMs"
          FROM messages WHERE model IS NOT NULL AND created_at >= ${first}`;

        const byDay = new Map(rows.map((row) => [toDay(row.date), row]));
        const days = Array.from({ length: DAYS }, (_, index) => {
          const date = toDay(addDays(first, index));
          const row = byDay.get(date);
          return {
            date,
            answers: row?.answers ?? 0,
            aiRequests: row?.aiRequests ?? 0,
            inputTokens: row?.inputTokens ?? 0,
            outputTokens: row?.outputTokens ?? 0,
          };
        });
        return {
          today: { answers: days.at(-1)?.answers ?? 0, limit: tenant.dailyAnswerCap },
          days,
          replies,
        };
      });
    },
  };
}

export type UsageService = ReturnType<typeof createUsageService>;
