import { z } from 'zod';

const count = z.number().int();

const isTimeZone = (name: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
};

export const reportQuerySchema = z.object({
  /** Of the owner, so that the busy hours are in their time. */
  timeZone: z.string().max(100).refine(isTimeZone, 'This time zone does not exist.').default('UTC'),
});

const periodSchema = z.object({
  conversations: count,
  withoutPerson: count.describe('The agent handled these alone'),
  tickets: count,
  ratings: count,
  averageRating: z.number().nullable(),
});

export const reportSchema = z.object({
  current: periodSchema.describe('The last 30 days'),
  previous: periodSchema.describe('The 30 days before'),
  stars: z.array(count).length(5).describe('How many ratings had 1 star, 2 stars, and so on'),
  hours: z.array(count).length(24).describe('Messages of customers in each hour of the day'),
  channels: z.array(
    z.object({ channel: z.enum(['web', 'telegram', 'messenger']), conversations: count }),
  ),
  poor: z
    .array(
      z.object({
        conversationId: z.uuid(),
        stars: count,
        comment: z.string().nullable(),
        ratedAt: z.iso.datetime(),
      }),
    )
    .describe('The newest ratings with 1 to 3 stars, at most 10'),
});

export type Report = z.output<typeof reportSchema>;
