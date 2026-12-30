/** One message of a customer, in the same form for every channel. */
export type IncomingMessage = {
  /** Given by the channel. A repeated delivery has the same one. */
  eventId: string;
  userId: string;
  /** Null for a photo, a voice message and so on. */
  text: string | null;
};

/** What the owner enters. The Messenger adapter also needs the secret of the Meta app. */
export type ChannelKeys = { token: string; appSecret?: string };

export type Account = { externalId: string; name: string };

/** Everything that is different between Telegram and Messenger. */
export type ChannelAdapter = {
  maxLength: number;
  /** Checks the keys and returns the bot or Page that they belong to. */
  getAccount(keys: ChannelKeys): Promise<Account>;
  /** Asks the channel to send messages to this server. */
  subscribe(keys: ChannelKeys, webhook: { url: string; secret: string }): Promise<void>;
  unsubscribe(keys: ChannelKeys): Promise<void>;
  showTyping(keys: ChannelKeys, userId: string): Promise<void>;
  send(keys: ChannelKeys, userId: string, text: string): Promise<void>;
};

/** The channel refused a request or did not answer. The message never contains a key. */
export class ChannelError extends Error {
  constructor(
    message: string,
    /** Null when there was no answer. */
    readonly status: number | null,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 15_000;

/** `name` is for error messages, because the address can contain a key. */
export async function callChannel(name: string, url: string, body?: object): Promise<unknown> {
  let response: Response;
  let answer: unknown;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body && { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    answer = await response.json();
  } catch {
    // The original error can contain the address.
    throw new ChannelError(`${name} did not answer`, null);
  }
  if (!response.ok) {
    throw new ChannelError(`${name}: ${response.status}`, response.status, readRetryAfter(answer));
  }
  return answer;
}

/** Telegram says how long to wait after too many messages. */
function readRetryAfter(answer: unknown): number | undefined {
  const seconds = (answer as { parameters?: { retry_after?: unknown } } | null)?.parameters
    ?.retry_after;
  return typeof seconds === 'number' ? seconds * 1000 : undefined;
}
