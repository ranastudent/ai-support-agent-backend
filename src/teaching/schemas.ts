import { z } from 'zod';

const oneLine = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

export const MAX_QUESTION = 300;
const MAX_ANSWER = 1500;

export const teachSchema = z.object({
  question: z
    .string({ error: 'Write the question.' })
    .transform(oneLine)
    .pipe(z.string().min(3, 'Write the question.').max(MAX_QUESTION, 'This question is too long.')),
  answer: z
    .string({ error: 'Write the answer.' })
    .trim()
    // The agent proves each fact with a quote, and one word proves nothing.
    .min(10, 'Write a full sentence, so that the agent can use it.')
    .max(MAX_ANSWER, `Use at most ${MAX_ANSWER} characters.`),
});

export const teachQuestionSchema = teachSchema.extend({
  unansweredId: z.uuid().optional().describe('The unanswered question that this answers'),
});

export const taughtAnswerSchema = z.object({
  id: z.uuid(),
  question: z.string(),
  answer: z.string(),
  status: z.enum(['pending', 'processing', 'ready', 'failed']),
  error: z.string().nullable().describe('Why it failed, or why it is still waiting'),
  createdAt: z.iso.datetime(),
});

export const unansweredSchema = z.object({
  id: z.uuid(),
  question: z.string(),
  times: z.number().int().describe('How often customers sent exactly this question'),
  conversationId: z.uuid().describe('Where it was asked last'),
  askedAt: z.iso.datetime(),
});

export const teachingSchema = z.object({
  unanswered: z.array(unansweredSchema),
  answers: z.array(taughtAnswerSchema),
});

export type TeachInput = z.output<typeof teachSchema>;
export type TaughtAnswer = z.output<typeof taughtAnswerSchema>;
export type Teaching = z.output<typeof teachingSchema>;
