import { z } from 'zod';

const optionalText = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

const isPostgresUrl = (value: string) => /^postgres(ql)?:\/\//.test(value);

const variables = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z
    .string({ error: 'is required' })
    .min(1, 'is required')
    .refine(isPostgresUrl, 'must start with postgres:// or postgresql://'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim().replace(/\/$/, ''))
        .filter(Boolean),
    ),
  JWT_SECRET: z.string({ error: 'is required' }).min(32, 'must have at least 32 characters'),
  /** `fake` works without any service, for development and tests. */
  AI_PROVIDER: z.enum(['gemini', 'fake']).default('gemini'),
  /** Without it, documents cannot be uploaded and the chat does not answer. */
  GEMINI_API_KEY: optionalText,
  /**
   * In the order in which they are tried. Both are free, and Google counts the limits of each
   * model separately.
   */
  ANSWER_MODELS: z
    .string()
    .default('gemini-3.5-flash-lite,gemini-3.1-flash-lite')
    .transform((value) => value.split(',').map((name) => name.trim()))
    .pipe(z.array(z.string().regex(/^[\w.-]+$/, 'must be names with commas between them'))),
  /** For all businesses together. The free AI plan allows about 500 requests a day per model. */
  DAILY_ANSWER_LIMIT: z.coerce.number().int().min(0).default(400),
  /** Server errors go as notifications to the devices of this account. */
  ALERT_EMAIL: optionalText,
  /** Without it, login with Google is turned off. */
  GOOGLE_CLIENT_ID: optionalText,
  /** A header with the visitor's address that the host always sets itself. */
  CLIENT_IP_HEADER: optionalText,
  /** The address of this API on the internet, for Telegram and Messenger. Render sets the second. */
  PUBLIC_URL: optionalText,
  RENDER_EXTERNAL_URL: optionalText,
  REDIS_URL: optionalText.refine(
    (value) => value === undefined || /^rediss?:\/\//.test(value),
    'must start with redis:// or rediss://',
  ),
});

const envSchema = variables.refine(
  (env) => env.NODE_ENV !== 'production' || env.AI_PROVIDER !== 'fake',
  { path: ['AI_PROVIDER'], error: 'must not be "fake" in production' },
);

export type Env = z.infer<typeof envSchema>;

/** Reads and checks the environment. Error messages name the variable, never its value. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map(
    (issue) => `- ${issue.path.join('.')}: ${issue.message}`,
  );
  throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
}
