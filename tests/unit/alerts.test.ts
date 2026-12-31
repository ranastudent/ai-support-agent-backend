import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFailureReporter } from '../../src/alerts/alerts.js';
import { createLogger } from '../../src/lib/logger.js';
import type { Notify } from '../../src/notifications/service.js';
import type { TicketService } from '../../src/tickets/service.js';
import { buildApp, accessTokens } from '../build-app.js';

const logger = createLogger({ level: 'silent' });
const failure = { method: 'GET', path: '/api/v1/orders' };

function build({ email, found = true }: { email?: string; found?: boolean }) {
  const notify = vi.fn<Notify>();
  const database = {
    $queryRaw: vi.fn(() => Promise.resolve(found ? [{ tenant_id: 'tenant-1' }] : [])),
  };
  const report = createFailureReporter({ database: database as never, notify, logger, email });
  return { report, notify, database };
}

afterEach(() => vi.useRealTimers());

describe('alerts about server errors', () => {
  it('tells the account once, and later how many it has missed', async () => {
    vi.useFakeTimers();
    const { report, notify } = build({ email: 'me@example.com' });
    report(failure);
    report(failure);
    report(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0]).toMatchObject(['tenant-1', { text: 'GET /api/v1/orders' }]);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    report(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(notify.mock.calls[1]?.[1].text).toBe(
      'GET /api/v1/orders, and 2 more since the last alert',
    );
  });

  it('does nothing without an email, or with one that has no account', async () => {
    const off = build({});
    off.report(failure);
    const unknown = build({ email: 'nobody@example.com', found: false });
    unknown.report(failure);
    await new Promise((resolve) => setImmediate(resolve));
    expect(off.database.$queryRaw).not.toHaveBeenCalled();
    expect(unknown.notify).not.toHaveBeenCalled();
  });

  it('is called for an error of the server, and not for a wrong request', async () => {
    const reportFailure = vi.fn();
    const tickets = {
      list: () => Promise.reject(new Error('broken')),
    } as unknown as TicketService;
    const app = buildApp({ reportFailure, tickets });
    const token = await accessTokens.sign({
      userId: crypto.randomUUID(),
      tenantId: crypto.randomUUID(),
    });
    await request(app).get('/api/v1/nothing').expect(404);
    expect(reportFailure).not.toHaveBeenCalled();
    const { status } = await request(app)
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${token}`);
    expect(status).toBe(500);
    expect(reportFailure).toHaveBeenCalledWith({ method: 'GET', path: '/api/v1/tickets' });
  });
});
