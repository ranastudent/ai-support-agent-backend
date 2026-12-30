import { pino, type DestinationStream, type Logger } from 'pino';

const MASK = '[redacted]';
const PASSWORD_IN_URL = /(\w+:\/\/[^\s:/@"]*:)[^\s@"]+(@)/g;

const SECRET_KEYS = [
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'secret',
  'authorization',
  'cookie',
  'DATABASE_URL',
  'DIRECT_URL',
  'REDIS_URL',
  'JWT_SECRET',
  'GEMINI_API_KEY',
];

/** Removes known secret values and URL passwords from a finished log line. */
export function createScrubber(secrets: readonly (string | undefined)[]) {
  const values = secrets.filter((value): value is string => !!value && value.length >= 6);
  return (line: string) => {
    let clean = line;
    for (const value of values) clean = clean.replaceAll(value, MASK);
    return clean.replace(PASSWORD_IN_URL, `$1${MASK}$2`);
  };
}

type LoggerOptions = {
  level: string;
  secrets?: readonly (string | undefined)[];
  destination?: DestinationStream;
};

/**
 * Secrets are removed twice: by field name, and by value from the finished line.
 * The second pass catches a secret that ends up inside an error message.
 */
export function createLogger({ level, secrets = [], destination }: LoggerOptions): Logger {
  const scrub = createScrubber(secrets);
  const output = destination ?? process.stdout;

  return pino(
    {
      level,
      redact: {
        paths: [
          ...SECRET_KEYS,
          ...SECRET_KEYS.map((key) => `*.${key}`),
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
        ],
        censor: MASK,
      },
    },
    { write: (line: string) => void output.write(scrub(line)) },
  );
}
