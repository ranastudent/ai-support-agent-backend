import { z } from 'zod';

const count = z.number().int();

export const usageSchema = z.object({
  today: z.object({
    answers: count,
    limit: count.describe('Answers per day. The day ends at midnight UTC.'),
  }),
  days: z
    .array(
      z.object({
        date: z.iso.date(),
        answers: count,
        aiRequests: count,
        inputTokens: count,
        outputTokens: count,
      }),
    )
    .describe('The last 14 days, oldest first'),
  replies: z
    .object({
      answered: count,
      conversation: count,
      handover: count,
      medianMs: count.nullable(),
    })
    .describe('What the agent did in the last 14 days'),
});

export type Usage = z.output<typeof usageSchema>;
