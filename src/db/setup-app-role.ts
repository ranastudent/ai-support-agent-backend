import 'dotenv/config';
import { createScrubber } from '../lib/logger.js';
import { ensureAppRole } from './app-role.js';

const { DATABASE_URL: appUrl, DIRECT_URL: ownerUrl } = process.env;

try {
  if (!appUrl || !ownerUrl) throw new Error('Set DATABASE_URL and DIRECT_URL.');
  await ensureAppRole({ ownerUrl, appUrl });
  process.stdout.write('Database role is ready.\n');
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `Database role setup failed: ${createScrubber([appUrl, ownerUrl])(message)}\n`,
  );
  process.exitCode = 1;
}
