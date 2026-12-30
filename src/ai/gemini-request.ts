import { z } from 'zod';
import { AiError } from './error.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const errorSchema = z.object({
  error: z.object({
    status: z
      .string()
      .regex(/^[A-Z_]+$/)
      .optional()
      .catch(undefined),
    details: z.array(z.object({ retryDelay: z.string().optional() })).catch([]),
  }),
});

type Request = {
  apiKey: string;
  model: string;
  method: 'batchEmbedContents' | 'generateContent';
  body: unknown;
  signal: AbortSignal;
  timeoutMs: number;
};

/** Sends one request. Every failure becomes an `AiError` without the text of the provider. */
export async function askGemini(request: Request): Promise<unknown> {
  const { apiKey, model, method, signal, timeoutMs } = request;
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(`${BASE}/${model}:${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(request.body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
    body = parseJson(await response.text());
  } catch {
    throw new AiError('Gemini did not answer', true);
  }
  if (!response.ok) throw refusal(response, body);
  return body;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function refusal({ status, headers }: Response, body: unknown): AiError {
  const error = errorSchema.safeParse(body).data?.error;
  // Google can also name the delay in the body, such as "34s".
  const delay = error?.details.find((detail) => detail.retryDelay)?.retryDelay;
  return new AiError(
    `Gemini answered ${status} ${error?.status ?? ''}`.trim(),
    status === 408 || status === 429 || status >= 500,
    readRetryAfter(headers.get('retry-after')) ?? readSeconds(delay?.replace(/s$/, '')),
  );
}

/** The header holds either seconds or a date. */
function readRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = readSeconds(value);
  if (seconds !== undefined) return seconds;
  const wait = Date.parse(value) - Date.now();
  return wait > 0 ? wait : undefined;
}

function readSeconds(value: string | undefined): number | undefined {
  return value && /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : undefined;
}
