import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveSpeech } from '../../src/ai/live-speech.js';
import type { Transcriber } from '../../src/ai/transcribe.js';
import type { AnswerModel } from '../../src/ai/answers.js';
import { AiError } from '../../src/ai/error.js';
import {
  createFakeAnswers,
  createFakeEmbeddings,
  createFakeTranscriber,
} from '../../src/ai/fake.js';
import { createAgent } from '../../src/chat/agent.js';
import type { SentMessage } from '../../src/chat/schemas.js';
import type {
  Chat,
  ConversationDetail,
  ConversationList,
  SentVoice,
} from '../../src/chat/schemas.js';
import { createConversationService } from '../../src/chat/conversations.js';
import { deleteOldVoice } from '../../src/chat/recordings.js';
import { createSearch } from '../../src/chat/search.js';
import { createChatService } from '../../src/chat/service.js';
import { createListen, createOpenLive } from '../../src/chat/voice.js';
import { createDatabase } from '../../src/db/client.js';
import { withTenant } from '../../src/db/tenant.js';
import { createLogger } from '../../src/lib/logger.js';
import type { WidgetSettings } from '../../src/widget/schemas.js';
import { createWidgetService } from '../../src/widget/service.js';
import { accessTokens, buildApp, chatTokens, DASHBOARD } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const embeddings = createFakeEmbeddings();
const fakeAnswers = createFakeAnswers();
const ask = vi.fn<AnswerModel['ask']>();
const search = createSearch(database, embeddings);
const logger = createLogger({ level: 'silent' });
const agent = createAgent(search, [{ name: 'fake', ask }], logger);
const transcribe = vi.fn<Transcriber['transcribe']>();
const openLive = vi.fn<LiveSpeech>();
const listen = createListen([{ name: 'fake', transcribe }], logger);
const chatService = createChatService({
  database,
  agent,
  listen,
  openLive: createOpenLive(openLive, logger),
  dailyAnswerLimit: 1000,
});
const conversations = createConversationService(database, () =>
  Promise.reject(new Error('A website needs no delivery')),
);
const widgets = createWidgetService(database);

let app: ReturnType<typeof buildApp>;
let a: string;
let b: string;
const { signal } = new AbortController();

async function addDocument(tenantId: string, filename: string, texts: string[], status = 'ready') {
  const { id } = await owner.document.create({
    data: {
      tenantId,
      filename,
      type: 'pdf',
      contentHash: crypto.randomUUID(),
      status: status as 'ready',
    },
  });
  const vectors = await embeddings.embedDocuments(filename, texts, signal);
  for (const [position, content] of texts.entries()) {
    await owner.$executeRaw`
      INSERT INTO document_chunks
        (tenant_id, document_id, position, page, content, token_count, embedding, embedding_model)
      VALUES (${tenantId}::uuid, ${id}::uuid, ${position}, ${position + 1}, ${content}, 1,
        ${JSON.stringify(vectors[position])}::vector, 'fake')`;
  }
}

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'Shop A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'Shop B', slug: crypto.randomUUID() } })).id;
  await addDocument(a, 'policy.pdf', ['We are open daily.', 'You can return shoes in 14 days.']);
  await addDocument(b, 'secret.pdf', ['The shoes of shop B cost 999 taka.']);
});
beforeEach(async () => {
  await owner.conversation.deleteMany();
  await owner.widget.deleteMany();
  await owner.usageDaily.deleteMany();
  transcribe.mockReset().mockImplementation(createFakeTranscriber().transcribe);
  ask.mockReset().mockImplementation(fakeAnswers.ask);
  // A new app also has new rate limits.
  app = buildApp({ widgets, conversations, chat: { service: chatService, tokens: chatTokens } });
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

type Method = 'get' | 'post' | 'put' | 'patch';
const call = async (tenantId: string, method: Method, path: string, body?: object) => {
  const token = await accessTokens.sign({ userId: crypto.randomUUID(), tenantId });
  const pending = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  return body ? pending.send(body) : pending;
};
const settings = async (tenantId = a) =>
  (await call(tenantId, 'get', '/widget-settings')).body as WidgetSettings;
const start = (body: object) =>
  request(app)
    .post('/api/v1/chat')
    .send({ timeZone: 'Asia/Dhaka', ...body });
const startChat = async (tenantId = a) => {
  const { publicKey } = await settings(tenantId);
  return ((await start({ key: publicKey })).body as { token: string }).token;
};
const send = (token: string, text: string) =>
  request(app).post('/api/v1/chat/messages').set('Authorization', `Bearer ${token}`).send({ text });
const readChat = async (token: string) =>
  (await request(app).get('/api/v1/chat/messages').set('Authorization', `Bearer ${token}`))
    .body as Chat;
const list = async (query = '', tenantId = a) =>
  (await call(tenantId, 'get', `/conversations${query}`)).body as ConversationList;

describe('widget settings', () => {
  it('creates one widget, also when two requests arrive together', async () => {
    const [first, second] = await Promise.all([settings(), settings()]);
    expect(first).toEqual(second);
    expect(first.publicKey).toMatch(/^w_[\w-]{24}$/);
    expect((await settings(b)).publicKey).not.toBe(first.publicKey);
  });

  it('saves changes and keeps only the origin of a website', async () => {
    const change = {
      title: ' Help ',
      welcomeMessage: 'হ্যালো!',
      color: '#AA00FF',
      allowedOrigins: ['https://shop.example.com/about?x=1'],
    };
    const reply = await call(a, 'put', '/widget-settings', change);
    expect(reply.body).toMatchObject({
      title: 'Help',
      color: '#aa00ff',
      allowedOrigins: ['https://shop.example.com'],
    });
    const wrong = { ...change, color: 'red;}', allowedOrigins: ['javascript:alert(1)'] };
    const refused = await call(a, 'put', '/widget-settings', wrong);
    expect(refused.status).toBe(400);
    expect(Object.keys((refused.body as { error: { fields: object } }).error.fields)).toEqual([
      'color',
      'allowedOrigins.0',
    ]);
  });
});

describe('starting a chat', () => {
  it('shows the look of the widget and nothing else', async () => {
    const { publicKey, title, welcomeMessage, color } = await settings();
    const reply = await start({ key: publicKey });
    expect(reply.status).toBe(201);
    expect(reply.body).toEqual({
      token: expect.any(String) as string,
      expiresInSeconds: 86_400,
      businessName: 'Shop A',
      title,
      welcomeMessage,
      color,
    });
    expect(await owner.conversation.count()).toBe(0);
  });

  it('refuses an unknown key, a closed region and other websites', async () => {
    const { publicKey: key, ...current } = await settings();
    expect((await start({ key: 'w_unknown' })).status).toBe(404);
    expect((await start({ key, timeZone: 'Europe/Paris' })).status).toBe(451);
    const allowedOrigins = ['https://shop.example.com'];
    await call(a, 'put', '/widget-settings', { ...current, allowedOrigins });
    expect((await start({ key })).status).toBe(403);
    expect((await start({ key, website: 'https://evil.example.com' })).status).toBe(403);
    expect((await start({ key, website: 'https://shop.example.com' })).status).toBe(201);
    expect((await start({ key, website: DASHBOARD })).status).toBe(201);
  });

  it('keeps the two kinds of tokens apart', async () => {
    const token = await startChat();
    const asOwner = request(app).get('/api/v1/conversations');
    expect((await asOwner.set('Authorization', `Bearer ${token}`)).status).toBe(401);
    const login = await accessTokens.sign({ userId: crypto.randomUUID(), tenantId: a });
    expect((await send(login, 'hi')).status).toBe(401);
    expect((await request(app).get('/api/v1/chat/messages')).status).toBe(401);
  });
});

describe('answering', () => {
  it('answers with the page and saves everything', async () => {
    const token = await startChat();
    const reply = await send(token, 'Can I return shoes?');
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      status: 'open',
      message: {
        role: 'agent',
        outcome: 'answered',
        sources: [{ document: 'policy.pdf', page: 2, quote: 'You can return shoes in 14 days.' }],
      },
    });
    const { messages } = await readChat(token);
    expect(messages.map(({ role }) => role)).toEqual(['customer', 'agent']);
    const saved = await owner.message.findFirstOrThrow({ where: { role: 'agent' } });
    expect(saved).toMatchObject({ model: 'fake', inputTokens: 0, handoverReason: null });
    expect(saved.topSimilarity).toBeGreaterThan(0.3);
    expect(saved.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('never uses the documents of another business', async () => {
    const reply = await send(await startChat(), 'What do the shoes of shop B cost in taka?');
    expect(JSON.stringify(ask.mock.calls)).not.toMatch(/999|secret/);
    // Without the id and the time, which can contain any digits.
    const { message } = reply.body as SentMessage;
    expect(JSON.stringify([message?.text, message?.sources, message?.form])).not.toMatch(
      /999|secret/,
    );
    const found = await search(b, 'return shoes', undefined, signal);
    expect(found.map(({ document }) => document)).toEqual(['secret.pdf']);
  });

  it('searches only finished documents, closest first', async () => {
    await addDocument(b, 'later.pdf', ['return shoes'], 'processing');
    await addDocument(b, 'tea.pdf', ['green tea', 'return tea']);
    const found = await search(b, 'green tea', 'return tea', signal);
    expect(
      found
        .map(({ text }) => text)
        .slice(0, 2)
        .sort(),
    ).toEqual(['green tea', 'return tea']);
    expect(found.some(({ document }) => document === 'later.pdf')).toBe(false);
    expect(found[0]?.similarity).toBeCloseTo(1);
    await owner.document.deleteMany({ where: { filename: { in: ['later.pdf', 'tea.pdf'] } } });
  });

  it('hands over an unknown question, and the owner sees it', async () => {
    const token = await startChat();
    const reply = await send(token, 'Do you sell motorbikes?');
    expect(reply.body).toMatchObject({
      status: 'needs_human',
      message: { outcome: 'handover', sources: [] },
    });
    const { conversations, needsHuman, hasMore } = await list('?status=needs_human');
    expect({ needsHuman, hasMore }).toEqual({ needsHuman: 1, hasMore: false });
    expect(conversations[0]?.preview).toBe('Do you sell motorbikes?');
    const id = conversations[0]?.id ?? '';
    const detail = (await call(a, 'get', `/conversations/${id}`)).body as ConversationDetail;
    expect(detail.messages[1]).toMatchObject({ handoverReason: 'not_in_documents' });
    // The customer does not see the reason.
    expect(JSON.stringify(reply.body)).not.toMatch(/not_in_documents/);

    expect((await call(a, 'patch', `/conversations/${id}`, { status: 'closed' })).status).toBe(204);
    expect((await readChat(token)).status).toBe('closed');
    await send(token, 'hello');
    expect((await readChat(token)).status).toBe('open');
  });

  it('sends the earlier messages along, up to eight', async () => {
    const token = await startChat();
    for (let i = 0; i < 6; i++) await send(token, `hello ${'x'.repeat(i)}`);
    const turns = ask.mock.lastCall?.[0].turns ?? [];
    expect(turns).toHaveLength(9);
    expect(turns.at(-3)).toEqual({ role: 'customer', text: 'hello xxxx' });
  });

  it('answers one message at a time', async () => {
    let finish = () => {};
    ask.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return fakeAnswers.ask(input);
    });
    const token = await startChat();
    const first = send(token, 'hello').then((reply) => reply.status);
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
    expect((await send(token, 'hello again')).status).toBe(409);
    finish();
    expect(await first).toBe(201);
    expect((await send(token, 'hello again')).status).toBe(201);
  });

  it('refuses empty and long messages, and too many', async () => {
    const token = await startChat();
    expect((await send(token, ' \0 ')).status).toBe(400);
    expect((await send(token, 'x'.repeat(1001))).status).toBe(400);
    for (let i = 0; i < 20; i++) expect((await send(token, 'hello')).status).toBe(201);
    const refused = await send(token, 'hello');
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('says so when no AI provider is set up', async () => {
    const service = createChatService({ database, agent: null, listen, dailyAnswerLimit: 1000 });
    app = buildApp({ widgets, chat: { service, tokens: chatTokens } });
    expect((await send(await startChat(), 'hello')).status).toBe(503);
  });
});

describe('a person in the chat', () => {
  const reply = (id: string, text: string, tenantId = a) =>
    call(tenantId, 'post', `/conversations/${id}/messages`, { text });
  const startWithQuestion = async () => {
    const token = await startChat();
    await send(token, 'Do you sell motorbikes?');
    return { token, id: (await list()).conversations[0]?.id ?? '' };
  };

  it('answers the customer, and the agent is quiet until it is called back', async () => {
    const { token, id } = await startWithQuestion();
    const written = await reply(id, ' Yes, from May. ');
    expect(written.status).toBe(201);
    expect(written.body).toMatchObject({ role: 'team', text: 'Yes, from May.' });
    const chat = await readChat(token);
    expect(chat).toMatchObject({ status: 'open', agentPaused: true });
    expect(chat.messages.at(-1)).toMatchObject({ role: 'team', text: 'Yes, from May.' });

    ask.mockClear();
    const next = await send(token, 'Can I return shoes?');
    expect(next.status).toBe(201);
    expect(next.body).toEqual({ status: 'needs_human', message: null });
    expect(ask).not.toHaveBeenCalled();
    expect((await list()).conversations[0]).toMatchObject({
      status: 'needs_human',
      agentPaused: true,
      preview: 'Can I return shoes?',
    });

    const change = { agentPaused: false, status: 'open' };
    expect((await call(a, 'patch', `/conversations/${id}`, change)).status).toBe(204);
    const answered = await send(token, 'Can I return shoes?');
    expect(answered.body).toMatchObject({ status: 'open', message: { outcome: 'answered' } });
    // The model knows who said it.
    expect(JSON.stringify(ask.mock.lastCall?.[0].turns)).toMatch(
      /Written by a person of the team\) Yes, from May/,
    );
  });

  it('keeps back an answer when a person was faster', async () => {
    const { token, id } = await startWithQuestion();
    ask.mockImplementation(async (...question) => {
      await reply(id, 'I am here.');
      return fakeAnswers.ask(...question);
    });
    expect((await send(token, 'Can I return shoes?')).body).toEqual({
      status: 'open',
      message: null,
    });
    expect((await readChat(token)).messages.at(-1)?.text).toBe('I am here.');
  });

  it('lets the agent come back after a day, and when the conversation ends', async () => {
    const { token, id } = await startWithQuestion();
    await reply(id, 'Hello');
    await owner.conversation.update({
      where: { id },
      data: { agentPausedUntil: new Date(Date.now() - 1000) },
    });
    expect((await send(token, 'Can I return shoes?')).body).toMatchObject({
      message: { outcome: 'answered' },
    });
    await reply(id, 'Bye');
    await call(a, 'patch', `/conversations/${id}`, { status: 'closed' });
    expect(await readChat(token)).toMatchObject({ status: 'closed', agentPaused: false });
  });

  it('refuses other businesses and empty input', async () => {
    const { token, id } = await startWithQuestion();
    expect((await reply(id, 'Hi', b)).status).toBe(404);
    expect((await reply(id, '  ')).status).toBe(400);
    expect((await call(a, 'patch', `/conversations/${id}`, {})).status).toBe(400);
    expect((await readChat(token)).messages).toHaveLength(2);
  });
});

describe('isolation of conversations', () => {
  it('hides conversations from other businesses', async () => {
    await send(await startChat(), 'Can I return shoes?');
    const id = (await list()).conversations[0]?.id ?? '';
    expect((await list('', b)).conversations).toEqual([]);
    expect((await call(b, 'get', `/conversations/${id}`)).status).toBe(404);
    expect((await call(b, 'patch', `/conversations/${id}`, { status: 'closed' })).status).toBe(404);
    // A forged id: a token of B with the conversation of A.
    const forged = await chatTokens.sign({ tenantId: b, conversationId: id });
    expect((await readChat(forged)).messages).toEqual([]);
    expect((await send(forged, 'hello')).status).toBe(500);
    expect(await owner.message.count({ where: { conversationId: id } })).toBe(2);

    const seen = await withTenant(database, b, async (tx) => [
      await tx.conversation.count(),
      await tx.message.count(),
      await tx.messageSource.count(),
      (await tx.conversation.updateMany({ data: { status: 'closed' } })).count,
    ]);
    expect(seen).toEqual([0, 0, 0, 0]);
    expect(await database.widget.count()).toBe(0);
  });

  it('cannot change what was said', async () => {
    await send(await startChat(), 'Can I return shoes?');
    const change = withTenant(database, a, (tx) =>
      tx.message.updateMany({ data: { content: 'other' } }),
    );
    await expect(change).rejects.toThrow(/permission denied/);
  });

  it('shows 30 conversations at a time', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
    const ids = Array.from({ length: 31 }, () => crypto.randomUUID());
    await owner.conversation.createMany({
      data: ids.map((id, i) => ({ id, tenantId: a, channel: 'web', lastMessageAt: at(i) })),
    });
    await owner.message.createMany({
      data: ids.map((conversationId) => ({
        tenantId: a,
        conversationId,
        role: 'customer',
        content: 'Hello',
      })),
    });
    const first = await list();
    expect(first.conversations).toHaveLength(30);
    expect(first.hasMore).toBe(true);
    const rest = await list(`?before=${first.conversations.at(-1)?.lastMessageAt}`);
    expect(rest.conversations.map((row) => row.lastMessageAt)).toEqual([at(0).toISOString()]);
  });
});

describe('voice', () => {
  const webm = (words: string) =>
    Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(8), Buffer.from(`fake:${words}`)]);
  const post = (token: string, path: string, body: Buffer) =>
    request(app)
      .post(`/api/v1/chat/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'audio/webm')
      .send(body);
  const play = (token: string, path: string) =>
    request(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).buffer(true);
  const say = async (token: string, words: string) =>
    (await post(token, 'voice-messages', webm(words))).body as SentVoice;

  it('turns speech into text and saves nothing', async () => {
    const token = await startChat();
    const words = webm('জুতা ফেরত দেওয়া যায়?');
    const reply = await post(token, 'transcript?language=bn', words);
    expect(transcribe.mock.lastCall?.[1]).toBe('bn');
    expect((await post(token, 'transcript?language=xx', words)).status).toBe(400);
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ text: 'জুতা ফেরত দেওয়া যায়?' });
    expect(await owner.conversation.count()).toBe(0);
    expect(await owner.voiceRecording.count()).toBe(0);
  });

  it('opens a live session for the chosen language, and says when that fails', async () => {
    const token = await startChat();
    const session = { url: 'wss://ai.example.com?access_token=once', setup: { model: 'live' } };
    openLive.mockResolvedValueOnce(session);
    const reply = await post(token, 'live-voice?language=en', Buffer.alloc(0));
    expect([reply.status, reply.body]).toEqual([201, session]);
    expect(openLive.mock.lastCall?.[0]).toBe('en');
    openLive.mockRejectedValueOnce(new AiError('limit', true));
    expect((await post(token, 'live-voice', Buffer.alloc(0))).status).toBe(503);
    expect((await post('wrong', 'live-voice', Buffer.alloc(0))).status).toBe(401);
  });

  it('saves a recording with its text and answers it', async () => {
    const token = await startChat();
    const sent = await say(token, 'Can I return shoes?');
    expect(sent.question).toMatchObject({
      role: 'customer',
      text: 'Can I return shoes?',
      voice: true,
    });
    expect(sent.message).toMatchObject({ outcome: 'answered', voice: false });
    const { messages } = await readChat(token);
    expect(messages.map(({ voice }) => voice)).toEqual([true, false]);

    const own = await play(token, `/chat/messages/${sent.question.id}/voice`);
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toBe('audio/webm');
    expect(own.body).toEqual(webm('Can I return shoes?'));
  });

  it('plays a recording only in its own conversation and for its own business', async () => {
    const { question } = await say(await startChat(), 'Can I return shoes?');
    const id = (await list()).conversations[0]?.id;
    const path = `/conversations/${id}/messages/${question.id}/voice`;
    expect((await call(a, 'get', path)).status).toBe(200);
    expect((await call(b, 'get', path)).status).toBe(404);
    const other = await play(await startChat(), `/chat/messages/${question.id}/voice`);
    expect(other.status).toBe(404);
  });

  it('explains what is wrong with a recording', async () => {
    const token = await startChat();
    const code = async (body: Buffer) => {
      const reply = await post(token, 'voice-messages', body);
      return [reply.status, (reply.body as { error: { code: string } }).error.code];
    };
    expect(await code(Buffer.from('<html>not a recording</html>'))).toEqual([
      415,
      'voice_wrong_type',
    ]);
    expect(await code(Buffer.alloc(1_000_001))).toEqual([413, 'voice_too_long']);
    expect(await code(webm('  '))).toEqual([422, 'voice_unclear']);
    transcribe.mockRejectedValue(new AiError('limit', true));
    expect(await code(webm('Hello'))).toEqual([503, 'voice_unavailable']);
    expect(await owner.message.count()).toBe(0);
  });

  it('deletes recordings after 30 days and keeps their text', async () => {
    const token = await startChat();
    const day = 24 * 60 * 60_000;
    const { question } = await say(token, 'Can I return shoes?');
    const setAge = (days: number) =>
      owner.voiceRecording.updateMany({ data: { createdAt: new Date(Date.now() - days * day) } });
    await setAge(29);
    await deleteOldVoice(database);
    expect(await owner.voiceRecording.count()).toBe(1);
    await setAge(31);
    await deleteOldVoice(database);
    expect(await owner.voiceRecording.count()).toBe(0);
    expect((await readChat(token)).messages[0]).toMatchObject({
      text: question.text,
      voice: false,
    });
  });
});
