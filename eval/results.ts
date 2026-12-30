import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';

const FOLDER = 'eval/reports';

const answerSchema = z.object({
  /** Of the question. */
  id: z.string(),
  reply: z.string(),
  outcome: z.string().nullable(),
  handoverReason: z.string().nullable(),
  form: z.object({ type: z.string(), value: z.string().nullable() }).nullable(),
  sources: z.array(z.object({ document: z.string(), quote: z.string() })),
  model: z.string().nullable(),
  milliseconds: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  /** How often the AI service gave no answer before this one. */
  unavailable: z.number(),
  /** Of the search for words. */
  passed: z.boolean(),
  /** Of a reader. `grounded` is null when the reply claims nothing about the business. */
  review: z
    .object({ correct: z.boolean(), grounded: z.boolean().nullable(), note: z.string().optional() })
    .nullable(),
});

const runSchema = z.object({
  name: z.string(),
  api: z.string(),
  date: z.string(),
  answers: z.array(answerSchema),
});

export type Answer = z.infer<typeof answerSchema>;
export type Run = z.infer<typeof runSchema>;

const path = (name: string) => `${FOLDER}/${name}.json`;

export function readRun(name: string): Run | null {
  if (!existsSync(path(name))) return null;
  return runSchema.parse(JSON.parse(readFileSync(path(name), 'utf8')));
}

export function saveRun(run: Run): void {
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(path(run.name), `${JSON.stringify(run, null, 2)}\n`);
}
