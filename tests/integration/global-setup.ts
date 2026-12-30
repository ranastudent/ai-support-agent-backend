import { execSync } from 'node:child_process';
import { getTestDatabaseUrl } from './test-database.js';

export default function setup() {
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DIRECT_URL: getTestDatabaseUrl() },
  });
}
