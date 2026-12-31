import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAnswers, createFakeEmbeddings } from '../../src/ai/fake.js';
import { createAgent } from '../../src/chat/agent.js';
import { createSearch } from '../../src/chat/search.js';
import { createChatService } from '../../src/chat/service.js';
import { createDatabase } from '../../src/db/client.js';
import { extractPassages } from '../../src/documents/extract.js';
import { createDocumentRunner } from '../../src/documents/runner.js';
import { createDocumentService } from '../../src/documents/service.js';
import { createLogger } from '../../src/lib/logger.js';
import type { TaughtAnswer, Teaching } from '../../src/teaching/schemas.js';
import { createTeachingService } from '../../src/teaching/service.js';
import { accessTokens, buildApp } from '../build-app.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const logger = createLogger({ level: 'silent' });
const embeddings = createFakeEmbeddings();
const runner = createDocumentRunner({ database, embeddings, logger, passagesPerMinute: 1e6 });
const chat = createChatService({
  database,
  agent: createAgent(createSearch(database, embeddings), [createFakeAnswers()], logger),
  listen: null,
  dailyAnswerLimit: 1000,
});
const app = buildApp({
  teaching: createTeachingService(database),
  documents: {
    service: createDocumentService(database, extractPassages),
    wakeRunner: runner.wake,
  },
});

let a: string;
let b: string;

type Method = 'get' | 'post' | 'put' | 'delete';
const call = async (tenantId: string, method: Method, path: string, body?: object) => {
  const token = await accessTokens.sign({ userId: crypto.randomUUID(), tenantId });
  const pending = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  return body ? pending.send(body) : pending;
};
const read = async (tenantId = a) => (await call(tenantId, 'get', '/teaching')).body as Teaching;
const ask = async (text: string, tenantId = a) =>
  (await chat.send({ tenantId, conversationId: crypto.randomUUID() }, 'web', text)).message;
const ready = () =>
  vi.waitFor(async () => {
    const { answers } = await read();
    expect(answers.every(({ status }) => status === 'ready')).toBe(true);
  });

const lesson = {
  question: 'Do you wrap a tea set as a gift?',
  answer: 'Yes, we wrap every tea set as a gift for 50 taka.',
};

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'Shop A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'Shop B', slug: crypto.randomUUID() } })).id;
});
beforeEach(async () => {
  await owner.conversation.deleteMany({ where: { tenantId: { in: [a, b] } } });
  await owner.document.deleteMany({ where: { tenantId: { in: [a, b] } } });
});
afterAll(async () => {
  await runner.stop();
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

describe('teaching', () => {
  it('lists what the agent did not know, and counts equal questions once', async () => {
    await ask('Hello');
    await ask('Do you wrap gifts?');
    await ask('do you  wrap gifts');
    await ask('Where can I park?');
    await ask('Where can I park?', b);
    const { unanswered } = await read();
    expect(unanswered.map(({ question, times }) => [question, times])).toEqual([
      ['Where can I park?', 1],
      ['do you  wrap gifts', 2],
    ]);
  });

  it('answers the next customer from what the owner taught, with a quote', async () => {
    expect(await ask('Can you wrap a tea set?')).toMatchObject({ outcome: 'handover' });
    const [asked] = (await read()).unanswered;
    const saved = await call(a, 'post', '/teaching/answers', {
      ...lesson,
      unansweredId: asked?.id,
    });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ ...lesson, status: 'pending' });
    expect((await read()).unanswered).toEqual([]);
    await ready();
    expect(await ask('Can you wrap a tea set?')).toMatchObject({
      outcome: 'answered',
      text: lesson.answer,
      sources: [{ document: lesson.question, quote: lesson.answer }],
    });
    // Another business learns nothing.
    expect(await ask('Can you wrap a tea set?', b)).toMatchObject({ outcome: 'handover' });
  });

  it('changes and deletes an answer', async () => {
    const { id } = (await call(a, 'post', '/teaching/answers', lesson)).body as TaughtAnswer;
    await ready();
    const answer = 'We wrap every tea set for free this month.';
    const changed = await call(a, 'put', `/teaching/answers/${id}`, { ...lesson, answer });
    expect(changed.status).toBe(200);
    await ready();
    expect(await ask('Can you wrap a tea set?')).toMatchObject({ text: answer });

    const next = (changed.body as TaughtAnswer).id;
    expect((await call(b, 'delete', `/teaching/answers/${next}`)).status).toBe(404);
    expect((await call(a, 'delete', `/teaching/answers/${next}`)).status).toBe(204);
    expect(await ask('Can you wrap a tea set?')).toMatchObject({ outcome: 'handover' });
  });

  it('takes a question off the list for this business only', async () => {
    await ask('Where can I park?');
    await ask('Where can I park');
    const id = (await read()).unanswered[0]?.id;
    expect((await call(b, 'delete', `/teaching/questions/${id}`)).status).toBe(404);
    expect((await read()).unanswered).toHaveLength(1);
    expect((await call(a, 'delete', `/teaching/questions/${id}`)).status).toBe(204);
    expect((await read()).unanswered).toEqual([]);
  });

  it('refuses a second answer to one question, and an answer without a sentence', async () => {
    await call(a, 'post', '/teaching/answers', lesson);
    const again = await call(a, 'post', '/teaching/answers', {
      ...lesson,
      question: lesson.question.toUpperCase(),
    });
    expect(again.body).toMatchObject({ error: { code: 'already_taught' } });
    const short = await call(a, 'post', '/teaching/answers', { question: 'Open?', answer: 'Yes' });
    expect(short.status).toBe(400);
    expect((await request(app).get('/api/v1/teaching')).status).toBe(401);
  });

  it('keeps answers apart from uploaded files', async () => {
    const { id } = (await call(a, 'post', '/teaching/answers', lesson)).body as TaughtAnswer;
    expect((await call(a, 'get', '/documents')).body).toEqual({ documents: [] });
    expect((await call(a, 'delete', `/documents/${id}`)).status).toBe(404);
  });
});
