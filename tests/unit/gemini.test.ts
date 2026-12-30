import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeminiEmbeddings } from '../../src/ai/gemini.js';
import { createEmbeddings } from '../../src/ai/provider.js';

const { signal } = new AbortController();
const vector = (value: number) => ({ values: Array<number>(768).fill(value) });
const embed = (texts: string[]) =>
  createGeminiEmbeddings('key').embedDocuments('faq.txt', texts, signal);

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);
const answer = (body: unknown, init?: ResponseInit) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), init));

afterEach(() => fetchMock.mockReset());

describe('Gemini embeddings', () => {
  it('sends each text as a request of its own and keeps the order', async () => {
    answer({ embeddings: [vector(1), vector(2)] });
    expect(await embed(['a', 'b'])).toEqual([vector(1).values, vector(2).values]);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toMatch(/\/models\/gemini-embedding-2:batchEmbedContents$/);
    expect(init?.headers).toMatchObject({ 'x-goog-api-key': 'key' });
    const { requests } = JSON.parse(init?.body as string) as { requests: unknown[] };
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual({
      model: 'models/gemini-embedding-2',
      content: { parts: [{ text: 'title: faq.txt | text: a' }] },
      embedContentConfig: { outputDimensionality: 768 },
    });
  });

  it.each([
    ['too few vectors', { embeddings: [vector(1)] }],
    ['a vector of another length', { embeddings: [vector(1), { values: [1, 2] }] }],
    ['something else', { hello: 1 }],
  ])('refuses %s', async (_name, body) => {
    answer(body);
    await expect(embed(['a', 'b'])).rejects.toMatchObject({ temporary: false });
  });

  it.each([
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [403, false],
  ])('knows whether trying again after %i can help', async (status, temporary) => {
    answer({ error: { status: 'SOME_REASON', message: 'private detail' } }, { status });
    const error = await embed(['a']).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ temporary, message: `Gemini answered ${status} SOME_REASON` });
  });

  it('reads how long to wait from the header or the body', async () => {
    const waits = async (headers: Record<string, string>, body: unknown = {}) => {
      answer(body, { status: 429, headers });
      return embed(['a']).catch((error: { retryAfterMs?: number }) => error.retryAfterMs);
    };
    expect(await waits({ 'Retry-After': '90' })).toBe(90_000);
    const date = new Date(Date.now() + 60_000).toUTCString();
    expect(await waits({ 'Retry-After': date })).toBeGreaterThan(50_000);
    expect(await waits({}, { error: { details: [{}, { retryDelay: '34.5s' }] } })).toBe(34_500);
    expect(await waits({})).toBeUndefined();
  });

  it('treats a network failure as temporary', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(embed(['a'])).rejects.toMatchObject({ temporary: true });
  });
});

describe('createEmbeddings', () => {
  it('has no provider without a key', () => {
    const provider = (key?: string) =>
      createEmbeddings({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: key });
    expect(provider()).toBeNull();
    expect(provider('k')?.model).toBe('gemini-embedding-2');
  });

  it('gives texts that share words a similar vector when it is fake', async () => {
    const fake = createEmbeddings({ AI_PROVIDER: 'fake', GEMINI_API_KEY: undefined });
    const texts = ['green tea', 'green tea price', 'open today'];
    const [tea = [], price = [], other = []] =
      (await fake?.embedDocuments('', texts, signal)) ?? [];
    const similarity = (a: number[], b: number[]) =>
      a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);
    expect(tea).toHaveLength(768);
    expect(similarity(tea, price)).toBeGreaterThan(similarity(tea, other));
  });
});
