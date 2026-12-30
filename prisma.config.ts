import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Migrations need a direct connection. The app itself uses the pooled DATABASE_URL.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DIRECT_URL ?? '' },
});
