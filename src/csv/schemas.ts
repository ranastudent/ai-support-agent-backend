import { z } from 'zod';

const count = z.number().int();

export const importQuerySchema = z.object({
  /** `true` only says what would happen. */
  check: z.enum(['true', 'false']).default('false'),
});

export const importResultSchema = z.object({
  added: count,
  changed: count,
  same: count.describe('Rows that say what is already saved'),
  problems: z
    .array(z.object({ line: count, message: z.string() }))
    .describe('The first 50 rows that are left out, with the line in the file'),
  leftOut: count.describe('How many rows have a problem'),
  ignoredColumns: z.array(z.string()).describe('Columns that mean nothing to the app'),
  sample: z
    .array(z.record(z.string(), z.string()))
    .describe('The first 5 rows, as the app understands them'),
});

export type ImportResult = z.output<typeof importResultSchema>;
