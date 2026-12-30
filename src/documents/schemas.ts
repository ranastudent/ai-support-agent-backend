import { z } from 'zod';

export const uploadQuerySchema = z.object({
  filename: z.string({ error: 'The name of the file is missing.' }),
});

export const documentSchema = z.object({
  id: z.uuid(),
  filename: z.string(),
  type: z.enum(['pdf', 'text', 'markdown', 'csv']),
  status: z.enum(['pending', 'processing', 'ready', 'failed']),
  pageCount: z.number().int().nullable(),
  error: z.string().nullable().describe('Why it failed, or why it is still waiting'),
  createdAt: z.iso.datetime(),
});

export const documentListSchema = z.object({ documents: z.array(documentSchema) });

export type DocumentInfo = z.output<typeof documentSchema>;
