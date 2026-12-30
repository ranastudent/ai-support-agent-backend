import { z } from 'zod';

const checkResult = z.enum(['ok', 'down']);

export const healthSchema = z.object({ status: z.literal('ok') });

export const statusSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    database: checkResult,
    redis: z.enum(['ok', 'down', 'disabled']),
  }),
});

export type StatusReport = z.infer<typeof statusSchema>;

/** A check resolves when the service answers and rejects when it does not. */
export type Check = () => Promise<unknown>;

export type StatusChecks = { database: Check; redis: Check | null };

const CHECK_TIMEOUT_MS = 10_000;

async function run(check: Check): Promise<'ok' | 'down'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Check timed out')), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return 'ok';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

export async function getStatus(checks: StatusChecks): Promise<StatusReport> {
  const [database, redis] = await Promise.all([
    run(checks.database),
    checks.redis ? run(checks.redis) : ('disabled' as const),
  ]);
  const healthy = database === 'ok' && redis !== 'down';
  return { status: healthy ? 'ok' : 'degraded', checks: { database, redis } };
}
