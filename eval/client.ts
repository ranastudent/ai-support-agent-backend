import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Chat, SentMessage } from '../src/chat/schemas.js';
import type { DocumentInfo } from '../src/documents/schemas.js';
import type { WidgetSettings } from '../src/widget/schemas.js';

/** The logins of the test businesses. It is not in Git. */
const ACCOUNT_FILE = 'eval/.accounts.json';
const TIMEOUT_MS = 120_000;

type Account = { api: string; name: string; email: string; password: string };
type CallOptions = { method?: string; token?: string; json?: object; file?: Buffer };

/** Uses a running API the way a browser does, so a test also covers its limits and checks. */
export function createClient(api: string) {
  async function call<T>(path: string, options: CallOptions = {}): Promise<T> {
    const { token, json, file } = options;
    const method = options.method ?? (json || file ? 'POST' : 'GET');
    for (;;) {
      const response = await fetch(`${api}/api/v1${path}`, {
        method,
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
          ...(json && { 'Content-Type': 'application/json' }),
          ...(file && { 'Content-Type': 'application/octet-stream' }),
        },
        body: json ? JSON.stringify(json) : file && new Uint8Array(file),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after') ?? 30);
        console.log(`  waiting ${seconds} s for the limit of the API`);
        await sleep((seconds + 1) * 1000);
        continue;
      }
      const text = await response.text();
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
      return (text ? JSON.parse(text) : null) as T;
    }
  }

  /** Signs the business up when this computer has no login with this name. */
  async function logIn(businessName: string, name = businessName): Promise<string> {
    const accounts = existsSync(ACCOUNT_FILE)
      ? (JSON.parse(readFileSync(ACCOUNT_FILE, 'utf8')) as Account[])
      : [];
    const saved = accounts.find((old) => old.api === api && old.name === name);
    if (saved) {
      const { email, password } = saved;
      const json = { email, password };
      return (await call<{ accessToken: string }>('/auth/login', { json })).accessToken;
    }
    const email = `${name === businessName ? 'evaluation' : name}-${randomBytes(4).toString('hex')}@example.com`;
    const password = randomBytes(18).toString('base64url');
    const json = { businessName, email, password };
    const { accessToken } = await call<{ accessToken: string }>('/auth/signup', { json });
    accounts.push({ api, name, email, password });
    writeFileSync(ACCOUNT_FILE, JSON.stringify(accounts));
    return accessToken;
  }

  /** Uploads the files that are missing, removes others, and waits until all are ready. */
  async function prepareDocuments(token: string, files: string[]): Promise<void> {
    const read = async () =>
      (await call<{ documents: DocumentInfo[] }>('/documents', { token })).documents;
    const names = files.map((file) => file.replace(/^.*\//, ''));
    const known = await read();
    for (const { id, filename } of known.filter((old) => !names.includes(old.filename))) {
      console.log(`  removing ${filename}`);
      await call(`/documents/${id}`, { token, method: 'DELETE' });
    }
    for (const [index, file] of files.entries()) {
      const name = names[index] ?? '';
      if (known.some(({ filename }) => filename === name)) continue;
      const path = `/documents?filename=${encodeURIComponent(name)}`;
      await call(path, { token, file: readFileSync(file) });
    }
    for (;;) {
      const documents = await read();
      const failed = documents.find(({ status }) => status === 'failed');
      if (failed) throw new Error(`${failed.filename}: ${failed.error}`);
      if (documents.every(({ status }) => status === 'ready')) return;
      await sleep(2000);
    }
  }

  return {
    call,
    logIn,
    prepareDocuments,
    /** Starts chats with the widget of the business. */
    async createChats(token: string) {
      const { publicKey } = await call<WidgetSettings>('/widget-settings', { token });
      return async () => {
        const json = { key: publicKey, timeZone: 'Asia/Dhaka' };
        const chat = await call<{ token: string }>('/chat', { json });
        return {
          say: (text: string) =>
            call<SentMessage>('/chat/messages', { token: chat.token, json: { text } }),
          checkOrder: (orderNumber: string, contact: string) =>
            call<SentMessage>('/chat/order', {
              token: chat.token,
              json: { orderNumber, contact },
            }),
          read: () => call<Chat>('/chat/messages', { token: chat.token }),
        };
      };
    },
  };
}

export type StartChat = Awaited<ReturnType<ReturnType<typeof createClient>['createChats']>>;

export function readApiAddress(): string {
  const api = process.argv[2];
  if (!api) throw new Error('Give the address of the API, such as http://localhost:4000');
  return api.replace(/\/$/, '');
}
