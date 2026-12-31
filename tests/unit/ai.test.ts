import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Turn } from '../../src/ai/answers.js';
import { createGeminiAnswers } from '../../src/ai/gemini-answers.js';
import { createGeminiEmbeddings } from '../../src/ai/gemini-embeddings.js';
import { createGeminiLive } from '../../src/ai/gemini-live.js';
import { createGeminiListener, createGeminiTranscriber } from '../../src/ai/gemini-transcribe.js';
import { createAiProvider } from '../../src/ai/provider.js';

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

describe('Gemini answers', () => {
  const tools = [{ name: 'hand_over', description: 'd', parameters: { type: 'object' } }];
  const ask = (turns: Turn[] = [{ role: 'customer', text: 'hi' }]) =>
    createGeminiAnswers('key', 'gemini-test').ask({ rules: 'rules', turns, tools, signal });
  const content = {
    role: 'model',
    parts: [
      { functionCall: { id: '7', name: 'hand_over', args: { a: 1 } }, thoughtSignature: 's' },
    ],
  };

  it('reads the call and counts thinking as output', async () => {
    answer({
      candidates: [{ content }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 3 },
    });
    expect(await ask()).toEqual({
      calls: [{ id: '7', name: 'hand_over', input: { a: 1 } }],
      // The signature must survive, because Gemini wants it back.
      native: content,
      inputTokens: 10,
      outputTokens: 5,
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toMatch(/\/models\/gemini-test:generateContent$/);
    expect(JSON.parse(init?.body as string)).toMatchObject({
      systemInstruction: { parts: [{ text: 'rules' }] },
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      toolConfig: { functionCallingConfig: { mode: 'ANY' } },
    });
  });

  it('sends its own turn back unchanged, with the result of the call', async () => {
    answer({ candidates: [{ content }] });
    const call = { id: '7', name: 'hand_over', input: {} };
    await ask([
      { role: 'calls', calls: [call], native: content },
      { role: 'results', results: [{ call, result: { error: 'x' } }] },
    ]);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as { contents: unknown };
    const functionResponse = { id: '7', name: 'hand_over', response: { error: 'x' } };
    expect(body.contents).toEqual([content, { role: 'user', parts: [{ functionResponse }] }]);
  });

  it.each([
    ['a blocked question', { promptFeedback: { blockReason: 'SAFETY' } }],
    ['a stopped answer', { candidates: [{ finishReason: 'SAFETY' }] }],
  ])('has no call after %s', async (_name, body) => {
    answer(body);
    expect((await ask()).calls).toEqual([]);
  });
});

describe('Gemini transcripts', () => {
  const recording = { bytes: Buffer.from('sound'), mimeType: 'audio/webm' };
  const sent = () => JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as object;

  it('asks Google not to store the recording and joins the text', async () => {
    answer({
      steps: [
        { type: 'thought' },
        {
          type: 'model_output',
          content: [
            { type: 'text', text: ' জুতা ' },
            { type: 'text', text: 'return?' },
          ],
        },
      ],
    });
    const text = await createGeminiTranscriber('key').transcribe(recording, 'bn', signal);
    expect(text).toBe('জুতা return?');
    expect(sent()).toMatchObject({
      store: false,
      input: [{ type: 'audio', data: 'c291bmQ=', mime_type: 'audio/webm' }],
      generation_config: { transcription_config: { language_codes: ['bn-BD'] } },
    });
  });

  it('refuses an answer without steps', async () => {
    answer({ hello: 1 });
    const pending = createGeminiTranscriber('key').transcribe(recording, 'bn', signal);
    await expect(pending).rejects.toMatchObject({ temporary: false });
  });

  it('reads the text of the second model', async () => {
    const say = (text: string) => answer({ candidates: [{ content: { parts: [{ text }] } }] });
    const listener = createGeminiListener('key');
    say('{"text":" Hello "}');
    expect(await listener.transcribe(recording, 'bn', signal)).toBe('Hello');
    say('Hello');
    await expect(listener.transcribe(recording, 'bn', signal)).rejects.toMatchObject({
      temporary: false,
    });
  });
});

describe('Gemini live speech', () => {
  it('gives the browser a short key for this model only, never the API key', async () => {
    answer({ name: 'auth_tokens/abc' });
    const before = Date.now();
    const { url, setup } = await createGeminiLive('secret')('bn', signal);
    expect(url).toMatch(/^wss:.*Constrained\?access_token=auth_tokens%2Fabc$/);
    expect(JSON.stringify({ url, setup })).not.toContain('secret');
    const [address, init] = fetchMock.mock.calls[0] ?? [];
    expect(address).toMatch(/\/v1beta\/auth_tokens$/);
    const body = JSON.parse(init?.body as string) as { expireTime: string };
    expect(body).toMatchObject({
      uses: 1,
      bidiGenerateContentSetup: { inputAudioTranscription: { languageCodes: ['bn-BD'] } },
    });
    expect(Date.parse(body.expireTime) - before).toBeLessThan(130_000);
  });
});

describe('createAiProvider', () => {
  const ANSWER_MODELS = ['first', 'second'];

  it('has no provider without a key', () => {
    const provider = (key?: string) =>
      createAiProvider({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: key, ANSWER_MODELS });
    expect(provider()).toBeNull();
    expect(provider('k')?.embeddings.model).toBe('gemini-embedding-2');
    expect(provider('k')?.answers.map(({ name }) => name)).toEqual(ANSWER_MODELS);
  });

  it('gives texts that share words a similar vector when it is fake', async () => {
    const fake = createAiProvider({
      AI_PROVIDER: 'fake',
      GEMINI_API_KEY: undefined,
      ANSWER_MODELS,
    });
    const texts = ['green tea', 'green tea price', 'open today'];
    const [tea = [], price = [], other = []] =
      (await fake?.embeddings.embedDocuments('', texts, signal)) ?? [];
    const similarity = (a: number[], b: number[]) =>
      a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);
    expect(tea).toHaveLength(768);
    expect(similarity(tea, price)).toBeGreaterThan(similarity(tea, other));
  });
});
