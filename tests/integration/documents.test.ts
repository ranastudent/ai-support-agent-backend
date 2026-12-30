import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmbeddingError, type EmbeddingProvider } from '../../src/ai/embeddings.js';
import { createFakeEmbeddings } from '../../src/ai/fake.js';
import { createDatabase } from '../../src/db/client.js';
import { withTenant } from '../../src/db/tenant.js';
import { extractPassages } from '../../src/documents/extract.js';
import { createDocumentRunner } from '../../src/documents/runner.js';
import type { DocumentInfo } from '../../src/documents/schemas.js';
import { createDocumentService } from '../../src/documents/service.js';
import { createLogger } from '../../src/lib/logger.js';
import { accessTokens, buildApp } from '../build-app.js';
import { createPdf } from '../pdf.js';
import { getTestAppUrl, getTestDatabaseUrl } from './test-database.js';

const owner = createDatabase(getTestDatabaseUrl());
const database = createDatabase(getTestAppUrl());
const service = createDocumentService(database, extractPassages);
const fake = createFakeEmbeddings();
const embedDocuments = vi.fn<EmbeddingProvider['embedDocuments']>();

let app: ReturnType<typeof buildApp>;
let runner: ReturnType<typeof createDocumentRunner>;
let a: string;
let b: string;

const createRunner = (firstDelayMs = 20) =>
  createDocumentRunner({
    database,
    embeddings: { model: 'fake', embedDocuments },
    logger: createLogger({ level: 'silent' }),
    passagesPerMinute: 1_000_000,
    firstDelayMs,
  });

beforeAll(async () => {
  a = (await owner.tenant.create({ data: { name: 'A', slug: crypto.randomUUID() } })).id;
  b = (await owner.tenant.create({ data: { name: 'B', slug: crypto.randomUUID() } })).id;
});
beforeEach(() => {
  embedDocuments.mockReset().mockImplementation(fake.embedDocuments);
  runner = createRunner();
  app = buildApp({ documents: { service, wakeRunner: runner.wake } });
});
afterEach(async () => {
  await runner.stop();
  await owner.document.deleteMany();
});
afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: { in: [a, b] } } });
  await Promise.all([owner.$disconnect(), database.$disconnect()]);
});

const authorization = async (tenantId: string) =>
  `Bearer ${await accessTokens.sign({ userId: crypto.randomUUID(), tenantId })}`;
const call = async (tenantId: string, method: 'get' | 'post' | 'delete', path = '') => {
  const url = `/api/v1/documents${path}`;
  const pending = request(app)[method](url);
  return pending.set('Authorization', await authorization(tenantId));
};
const upload = async (filename: string, content: string | Buffer, tenantId = a) =>
  request(app)
    .post('/api/v1/documents')
    .query({ filename })
    .set('Authorization', await authorization(tenantId))
    .set('Content-Type', 'application/octet-stream')
    .send(content);
const list = async (tenantId = a) =>
  ((await call(tenantId, 'get')).body as { documents: DocumentInfo[] }).documents;
const waitForStatus = (status: string) =>
  vi.waitFor(async () => expect((await list())[0]?.status).toBe(status), { timeout: 4000 });
const add = (text: string, tenantId = a) =>
  service.add(tenantId, { filename: 'faq.txt', type: 'text', bytes: Buffer.from(text) });
/** Each paragraph is long enough to become a passage of its own. */
const passages = (count: number) =>
  Array.from({ length: count }, (_, i) => `n${i} ${'word '.repeat(200)}`).join('\n\n');
const sentTexts = () => embedDocuments.mock.calls.flatMap(([, texts]) => texts);

describe('uploading', () => {
  it.each([
    ['menu.pdf', createPdf(['First page.', 'Second page.']), 2, [1, 2]],
    ['faq.txt', 'আমরা প্রতিদিন খোলা।', null, [null]],
    ['faq.md', '# Hours\n\nEvery day.', null, [null]],
    ['prices.csv', 'name,price\nTea,30', null, [null]],
  ])('makes %s ready for the search', async (filename, content, pageCount, pages) => {
    const reply = await upload(filename, content);
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({ filename, status: 'pending', pageCount, error: null });
    await waitForStatus('ready');

    const chunks = await owner.$queryRaw`
      SELECT page, embedding_model AS model, vector_dims(embedding) AS size
      FROM document_chunks ORDER BY position`;
    expect(chunks).toEqual(pages.map((page) => ({ page, model: 'fake', size: 768 })));
  });

  it('refuses the same content twice, but not from another business', async () => {
    expect((await upload('a.txt', 'hello')).status).toBe(201);
    const again = await upload('b.txt', 'hello');
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: { code: 'already_uploaded' } });
    expect((await upload('a.txt', 'hello', b)).status).toBe(201);
  });

  it('allows 20 documents, also when two arrive together', async () => {
    for (let i = 0; i < 19; i++) await add(`text ${i}`);
    const results = await Promise.allSettled([add('one more'), add('and another')]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(add('too many')).rejects.toMatchObject({ code: 'document_limit' });
  });

  it('stores nothing when the file cannot be read', async () => {
    expect((await upload('a.pdf', 'not a pdf')).status).toBe(422);
    expect(await list()).toEqual([]);
  });
});

describe('processing', () => {
  it('continues after an interruption without sending a passage twice', async () => {
    embedDocuments.mockImplementationOnce(fake.embedDocuments).mockImplementationOnce(
      (_title, _texts, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new EmbeddingError('stopped', true)));
        }),
    );
    await add(passages(45));
    runner.wake();
    await vi.waitFor(() => expect(embedDocuments).toHaveBeenCalledTimes(2));
    await runner.stop();
    expect((await list())[0]).toMatchObject({ status: 'pending', error: null });

    embedDocuments.mockClear();
    runner = createRunner();
    runner.wake();
    await waitForStatus('ready');
    expect(sentTexts()).toHaveLength(25);
    expect(sentTexts()[0]).toMatch(/^n20 /);
    expect(new Set(sentTexts()).size).toBe(25);
  });

  it('tries again by itself when the service is busy', async () => {
    embedDocuments.mockRejectedValueOnce(new EmbeddingError('busy', true, 500));
    await upload('a.txt', 'hello');
    await vi.waitFor(async () => expect((await list())[0]?.error).toMatch(/tried again/));
    const waitingSince = Date.now();
    expect((await list())[0]?.status).toBe('pending');
    await waitForStatus('ready');
    expect(Date.now() - waitingSince).toBeGreaterThan(200);
    expect((await list())[0]?.error).toBeNull();
    expect(embedDocuments).toHaveBeenCalledTimes(2);
  });

  it('fails with a plain reason, and only then can be tried again by hand', async () => {
    embedDocuments.mockRejectedValueOnce(new EmbeddingError('Gemini answered 403', false));
    const { id } = (await upload('a.txt', 'hello')).body as DocumentInfo;
    await waitForStatus('failed');
    expect((await list())[0]?.error).toMatch(/could not process/);

    expect((await call(a, 'post', `/${id}/retry`)).body).toMatchObject({ status: 'pending' });
    await waitForStatus('ready');
    const again = await call(a, 'post', `/${id}/retry`);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: { code: 'document_not_failed' } });
  });

  it('tries for a little more than a day before it gives up', async () => {
    // The real delays, without waiting for them: each try is made due by hand.
    embedDocuments.mockRejectedValue(new EmbeddingError('busy', true));
    const { id } = await add('hello');
    const read = () => owner.document.findUniqueOrThrow({ where: { id } });
    let waitedMs = 0;
    for (;;) {
      const before = await read();
      // A new runner has no pause left over from the last try.
      await runner.stop();
      runner = createRunner(30_000);
      await owner.document.update({ where: { id }, data: { nextAttemptAt: new Date(0) } });
      runner.wake();
      await vi.waitFor(async () => expect((await read()).attempts).toBe(before.attempts + 1));
      const { status, nextAttemptAt } = await read();
      if (status === 'failed') break;
      const delayMs = nextAttemptAt.getTime() - Date.now();
      expect(delayMs).toBeLessThanOrEqual(60 * 60_000);
      waitedMs += delayMs;
    }
    expect(waitedMs / 3_600_000).toBeGreaterThan(24);
    expect(waitedMs / 3_600_000).toBeLessThan(26);
    expect((await list())[0]?.error).toMatch(/did not answer/);
  }, 30_000);

  it('does not mind when a document is deleted while it is processed', async () => {
    let finish = () => {};
    embedDocuments.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return fake.embedDocuments(...args);
    });
    const { id } = (await upload('a.txt', 'first')).body as DocumentInfo;
    await vi.waitFor(() => expect(embedDocuments).toHaveBeenCalled());
    expect((await call(a, 'delete', `/${id}`)).status).toBe(204);
    expect(await owner.documentChunk.count()).toBe(0);
    finish();
    await upload('b.txt', 'second');
    await waitForStatus('ready');
  });
});

describe('claiming', () => {
  const claim = () =>
    database.$queryRaw<unknown[]>`SELECT document_id, tenant_id FROM claim_document()`;
  const change = (id: string, data: Parameters<typeof owner.document.update>[0]['data']) =>
    owner.document.update({ where: { id }, data });
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

  it('gives each document to one runner and shows only two ids', async () => {
    const { id } = await add('hello', b);
    const results = await Promise.all([claim(), claim(), claim()]);
    expect(results.flat()).toEqual([{ document_id: id, tenant_id: b }]);
  });

  it('can claim a new document at once when the clock of the server is ahead', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
    try {
      await add('hello');
    } finally {
      vi.useRealTimers();
    }
    expect(await claim()).toHaveLength(1);
  });

  it('takes over a document whose runner has been silent for five minutes', async () => {
    const { id } = await add('hello');
    expect(await claim()).toHaveLength(1);
    await change(id, { lockedAt: minutesAgo(4) });
    expect(await claim()).toEqual([]);
    await change(id, { lockedAt: minutesAgo(6) });
    expect(await claim()).toHaveLength(1);
  });

  it('leaves finished, failed and postponed documents alone', async () => {
    const nextAttemptAt = minutesAgo(-1);
    await change((await add('one')).id, { status: 'ready' });
    await change((await add('two')).id, { status: 'failed' });
    await change((await add('three')).id, { nextAttemptAt });
    expect(await claim()).toEqual([]);
    const due = await database.$queryRaw`SELECT next_document_due() AS at`;
    expect(due).toEqual([{ at: nextAttemptAt }]);
  });
});

describe('isolation of documents', () => {
  it('hides the documents and passages of others', async () => {
    const { id } = await add('hello');
    expect(await list(b)).toEqual([]);
    const seen = await withTenant(database, b, async (tx) => [
      await tx.document.count(),
      await tx.documentChunk.count(),
      (await tx.document.deleteMany()).count,
      (await tx.documentChunk.updateMany({ data: { embeddingModel: null } })).count,
    ]);
    expect(seen).toEqual([0, 0, 0, 0]);
    expect(await database.document.count()).toBe(0);
    expect((await call(b, 'delete', `/${id}`)).status).toBe(404);
    expect((await call(b, 'post', `/${id}/retry`)).status).toBe(404);
    expect(await list()).toHaveLength(1);
  });

  it('cannot add a document or a passage to another business', async () => {
    const { id } = await add('hello');
    const createDocument = withTenant(database, b, (tx) =>
      tx.document.create({
        data: { tenantId: a, filename: 'x.txt', type: 'text', contentHash: 'x' },
      }),
    );
    await expect(createDocument).rejects.toThrow(/row-level security/);

    const createPassage = (tenantId: string) =>
      withTenant(database, b, (tx) =>
        tx.documentChunk.createMany({
          data: [{ tenantId, documentId: id, position: 9, content: 'x', tokenCount: 1 }],
        }),
      );
    await expect(createPassage(a)).rejects.toThrow(/row-level security/);
    // Its own tenant id, but the document of another business.
    await expect(createPassage(b)).rejects.toThrow(/foreign key/i);
  });

  it('cannot change what was uploaded', async () => {
    await add('hello');
    const changeText = withTenant(database, a, (tx) =>
      tx.documentChunk.updateMany({ data: { content: 'other' } }),
    );
    await expect(changeText).rejects.toThrow(/permission denied/);
    const rename = withTenant(database, a, (tx) =>
      tx.document.updateMany({ data: { filename: 'other' } }),
    );
    await expect(rename).rejects.toThrow(/permission denied/);
  });
});
