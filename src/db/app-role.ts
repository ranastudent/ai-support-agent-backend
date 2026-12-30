import pg from 'pg';

export const APP_ROLE = 'app_user';

type Options = { ownerUrl: string; appUrl: string; role?: string };

/**
 * Makes sure the API's limited role can log in with the credentials in `appUrl`,
 * then checks that it really is limited. Runs after the migrations on each deploy.
 */
export async function ensureAppRole({ ownerUrl, appUrl, role = APP_ROLE }: Options) {
  const app = new URL(appUrl);
  if (app.username !== role) {
    throw new Error(`DATABASE_URL must log in as "${role}", not as the database owner.`);
  }
  if (!app.password) throw new Error('DATABASE_URL has no password.');

  if (!(await canLogIn(appUrl))) {
    await withClient(ownerUrl, async (client) => {
      const password = client.escapeLiteral(decodeURIComponent(app.password));
      await client.query(`ALTER ROLE ${client.escapeIdentifier(role)} LOGIN PASSWORD ${password}`);
    });
  }

  await withClient(appUrl, async (client) => {
    const result = await client.query<{ unlimited: boolean }>(
      'SELECT rolsuper OR rolbypassrls AS unlimited FROM pg_roles WHERE rolname = current_user',
    );
    if (result.rows[0]?.unlimited !== false) {
      throw new Error(`The role "${role}" can bypass row-level security.`);
    }
  });
}

async function canLogIn(url: string): Promise<boolean> {
  try {
    await withClient(url, () => Promise.resolve());
    return true;
  } catch {
    return false;
  }
}

async function withClient(url: string, work: (client: pg.Client) => Promise<void>) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15_000 });
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}
