import { execSync } from 'node:child_process';
import pg from 'pg';
import { getTestDatabaseUrl } from './test-database.js';

export default async function setup() {
  const connectionString = getTestDatabaseUrl();
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DIRECT_URL: connectionString },
  });

  // The tests switch from the owner to the limited role. A superuser may do that anyway.
  const client = new pg.Client({ connectionString });
  await client.connect();
  await client.query('GRANT app_user TO CURRENT_USER');
  await client.end();
}
