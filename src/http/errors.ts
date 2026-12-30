import { z } from 'zod';

export const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});

type Extra = { fields?: Record<string, string>; retryAfterSeconds?: number };

/** An error that is safe to show to the caller. Anything else becomes a plain 500. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Extra = {},
  ) {
    super(message);
  }
}

/** Checks a request body. Problems are reported per field and never repeat the value. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'body'] ??= issue.message;
  throw new HttpError(400, 'invalid_input', 'Some fields need attention.', { fields });
}

/** Returns null for anything that is not a UUID, which Postgres would refuse. */
export function readUuid(value: unknown): string | null {
  return z.uuid().safeParse(value).data ?? null;
}
