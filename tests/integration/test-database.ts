import 'dotenv/config';

/** Refuses anything that is not clearly a test database, so real data is never touched. */
export function getTestDatabaseUrl(value = process.env.TEST_DATABASE_URL): string {
  if (!value) throw new Error('Set TEST_DATABASE_URL to run the integration tests.');
  const name = new URL(value).pathname.slice(1);
  if (!name.endsWith('_test')) {
    throw new Error('The database name in TEST_DATABASE_URL must end in "_test".');
  }
  return value;
}

/** The same database, but limited like the live API: every query runs as `app_user`. */
export function getTestAppUrl(): string {
  const url = new URL(getTestDatabaseUrl());
  url.searchParams.set('options', '-c role=app_user');
  return url.toString();
}
