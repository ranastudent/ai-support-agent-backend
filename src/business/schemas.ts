import { z } from 'zod';

export const deleteBusinessSchema = z.object({
  businessName: z.string({ error: 'Enter the name of your business.' }).trim().max(80),
  password: z
    .string()
    .max(128)
    .optional()
    .describe('Needed when the account has a password. An account with only Google has none.'),
});

export type DeleteBusinessInput = z.output<typeof deleteBusinessSchema>;
