import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuthService, type Session } from '../../src/auth/service.js';
import { ensureAppRole } from '../../src/db/app-role.js';
import { createDatabase } from '../../src/db/client.js';
import { withTenant } from '../../src/db/tenant.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const app = createDatabase(getTestAppUrl());
const service = createAuthService(app);

let a: Session;
let b: Session;
const emailB = `b-${crypto.randomUUID()}@example.com`;

async function signUp(email: string): Promise<Session> {
  const session = await service.signUp({ businessName: 'Shop', email, password: 'long password' });
  if (!session) throw new Error('Signup failed');
  return session;
}

beforeAll(async () => {
  a = await signUp(`a-${crypto.randomUUID()}@example.com`);
  b = await signUp(emailB);
});

afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a.tenantId, b.tenantId] } } });
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describe('tenant isolation', () => {
  it('shows a tenant only its own rows, even without a filter', async () => {
    const rows = await withTenant(app, a.tenantId, async (tx) => ({
      tenants: await tx.tenant.findMany(),
      users: await tx.user.findMany(),
      tokens: await tx.refreshToken.findMany(),
    }));
    expect(rows.tenants.map((row) => row.id)).toEqual([a.tenantId]);
    expect(rows.users.map((row) => row.id)).toEqual([a.userId]);
    expect(rows.tokens.map((row) => row.tenantId)).toEqual([a.tenantId]);
  });

  it('cannot reach another tenant by asking for it directly', async () => {
    const found = await withTenant(app, a.tenantId, (tx) =>
      tx.user.findFirst({ where: { tenantId: b.tenantId } }),
    );
    expect(found).toBeNull();
  });

  it('cannot change or delete rows of another tenant', async () => {
    const counts = await withTenant(app, a.tenantId, async (tx) => [
      await tx.refreshToken.updateMany({
        where: { tenantId: b.tenantId },
        data: { rotatedAt: new Date() },
      }),
      await tx.refreshToken.deleteMany({ where: { tenantId: b.tenantId } }),
    ]);
    expect(counts).toEqual([{ count: 0 }, { count: 0 }]);
    // An unfiltered delete removes only the tenant's own rows.
    await withTenant(app, a.tenantId, (tx) => tx.refreshToken.deleteMany());
    expect(await owner.refreshToken.count({ where: { tenantId: b.tenantId } })).toBe(1);
  });

  it('cannot add a row to another tenant or move one there', async () => {
    const add = withTenant(app, a.tenantId, (tx) =>
      tx.user.create({
        data: {
          role: 'owner',
          tenantId: b.tenantId,
          email: `x-${crypto.randomUUID()}@example.com`,
          passwordHash: 'x',
        },
      }),
    );
    await expect(add).rejects.toThrow(/row-level security/);
    const move = withTenant(app, b.tenantId, (tx) =>
      tx.refreshToken.updateMany({ data: { tenantId: a.tenantId } }),
    );
    await expect(move).rejects.toThrow(/row-level security/);
  });

  it('can change only the two Google columns of a user, and only in its own tenant', async () => {
    const all = await withTenant(app, a.tenantId, (tx) =>
      tx.user.updateMany({ data: { emailVerified: true } }),
    );
    expect(all).toEqual({ count: 1 });
    const other = await owner.user.findUniqueOrThrow({ where: { id: b.userId } });
    expect(other.emailVerified).toBe(false);

    for (const data of [
      { email: `x-${crypto.randomUUID()}@example.com` },
      { passwordHash: 'x' },
      { tenantId: b.tenantId },
    ]) {
      const change = withTenant(app, a.tenantId, (tx) => tx.user.updateMany({ data }));
      await expect(change).rejects.toThrow(/permission denied/);
    }
  });

  it('does not store a user without a way to log in', async () => {
    const create = owner.user.create({
      data: { role: 'owner', tenantId: a.tenantId, email: `x-${crypto.randomUUID()}@example.com` },
    });
    await expect(create).rejects.toThrow(/users_password_or_google/);
  });

  it('sees nothing when no tenant is set, also after another request used the connection', async () => {
    await withTenant(app, a.tenantId, (tx) => tx.user.count());
    expect(await app.user.count()).toBe(0);
    expect(await app.tenant.count()).toBe(0);
  });

  it('finds a login only for the exact email', async () => {
    const find = (email: string) => app.$queryRaw<unknown[]>`SELECT * FROM find_login(${email})`;
    expect(await find(emailB)).toHaveLength(1);
    expect(await find('%')).toHaveLength(0);
  });

  it('finds a Google login only for the exact account', async () => {
    const googleId = crypto.randomUUID();
    await owner.user.update({ where: { id: b.userId }, data: { googleId } });
    const find = (id: string) => app.$queryRaw<unknown[]>`SELECT * FROM find_google_login(${id})`;
    expect(await find(googleId)).toEqual([{ user_id: b.userId, tenant_id: b.tenantId }]);
    expect(await find('%')).toEqual([]);
  });

  // Fails when a later migration adds a table and forgets to protect it.
  it('protects every table the API can use', async () => {
    const open = await owner.$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
        AND has_any_column_privilege('app_user', c.oid, 'SELECT, INSERT, UPDATE')
        AND NOT (c.relrowsecurity AND EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid))`;
    expect(open).toEqual([]);
    const unusable = await owner.$queryRaw<{ name: string }[]>`
      SELECT relname AS name FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
        AND relname <> '_prisma_migrations'
        AND NOT has_table_privilege('app_user', oid, 'SELECT')`;
    expect(unusable).toEqual([]);
  });
});

describe('ensureAppRole', () => {
  const ownerUrl = getTestDatabaseUrl();
  const role = `role_${crypto.randomUUID().slice(0, 8)}`;
  const appUrl = (password: string) => {
    const url = new URL(ownerUrl);
    url.username = role;
    url.password = password;
    return url.toString();
  };

  afterAll(() => owner.$executeRawUnsafe(`DROP ROLE IF EXISTS ${role}`));

  it('turns on the login and follows a changed password', async () => {
    await owner.$executeRawUnsafe(`CREATE ROLE ${role} NOLOGIN`);
    for (const password of [`it's-${crypto.randomUUID()}`, `next-${crypto.randomUUID()}`])
      await ensureAppRole({ ownerUrl, appUrl: appUrl(password), role });
  });

  it('refuses a role that can bypass the policies', async () => {
    await owner.$executeRawUnsafe(`ALTER ROLE ${role} BYPASSRLS`);
    const check = ensureAppRole({ ownerUrl, appUrl: appUrl(`a-${crypto.randomUUID()}`), role });
    await expect(check).rejects.toThrow(/bypass row-level security/);
  });

  it('refuses the owner login', async () => {
    await expect(ensureAppRole({ ownerUrl, appUrl: ownerUrl })).rejects.toThrow(/app_user/);
  });
});
