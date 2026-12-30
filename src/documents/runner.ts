import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import type { EmbeddingProvider } from '../ai/embeddings.js';
import { AiError } from '../ai/error.js';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Prisma } from '../generated/prisma/client.js';

const BATCH_SIZE = 20;
/** With the batch that goes first, any minute stays below 100. The free plan has a low limit. */
const PASSAGES_PER_MINUTE = 75;
/** With the delays below this takes about 25 hours. The daily limit of Gemini resets in that time. */
const MAX_ATTEMPTS = 32;
const FIRST_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;
const DATABASE_RETRY_MS = 60_000;

const WAITING = 'The AI service is busy. This document will be tried again automatically.';
const GAVE_UP = 'The AI service did not answer for a long time. Please try again later.';
const REFUSED = 'The AI service could not process this document. Please try again later.';

type Job = { document_id: string; tenant_id: string };
type Dependencies = {
  database: Database;
  embeddings: EmbeddingProvider;
  logger: Logger;
  /** Tests use other values, so that they do not have to wait. */
  passagesPerMinute?: number;
  firstDelayMs?: number;
};

/**
 * Turns the passages of waiting documents into vectors, one document at a time. All state is
 * in the database, so work that a restart interrupts continues where it stopped.
 *
 * It never polls, because that would keep the free database awake. `wake` starts it, and
 * while a document waits for its next try, one timer does.
 */
export function createDocumentRunner({
  database,
  embeddings,
  logger,
  passagesPerMinute = PASSAGES_PER_MINUTE,
  firstDelayMs = FIRST_DELAY_MS,
}: Dependencies) {
  const stopping = new AbortController();
  const { signal } = stopping;
  let running: Promise<void> | null = null;
  let wokenAgain = false;
  let timer: NodeJS.Timeout | undefined;
  /** Shared by all documents, so that the app stays below the limit of the service. */
  let nextRequestAt = 0;

  function wake() {
    if (signal.aborted) return;
    if (running) {
      wokenAgain = true;
      return;
    }
    clearTimeout(timer);
    running = work()
      .catch((error: unknown) => {
        logger.error({ err: error }, 'Document runner failed');
        wakeIn(DATABASE_RETRY_MS);
      })
      .finally(() => {
        running = null;
        if (!wokenAgain) return;
        wokenAgain = false;
        wake();
      });
  }

  function wakeIn(ms: number) {
    clearTimeout(timer);
    if (!signal.aborted) timer = setTimeout(wake, Math.max(ms, 0));
  }

  async function work() {
    while (!signal.aborted) {
      const [job] = await database.$queryRaw<Job[]>`
        SELECT document_id, tenant_id FROM claim_document()`;
      if (!job) break;
      await processDocument(job);
    }
    if (signal.aborted) return;
    const [next] = await database.$queryRaw<{ ms: number | null }[]>`
      SELECT (extract(epoch FROM next_document_due() - now()) * 1000)::float8 AS ms`;
    if (next?.ms != null) wakeIn(next.ms);
  }

  async function processDocument(job: Job) {
    const startedAt = Date.now();
    const log = logger.child({ documentId: job.document_id });
    let passages = 0;
    try {
      for (;;) {
        const document = await loadNextBatch(job);
        if (!document) return log.info('Document was deleted during processing');
        const { filename, chunks } = document;
        if (chunks.length === 0) break;

        await waitForTurn(chunks.length);
        const texts = chunks.map((chunk) => chunk.content);
        const vectors = await embeddings.embedDocuments(filename, texts, signal);
        const ids = chunks.map((chunk) => chunk.id);
        await saveBatch(job, ids, vectors);
        passages += chunks.length;
      }
      await update(job, { status: 'ready', error: null, lockedAt: null });
      log.info({ passages, durationMs: Date.now() - startedAt }, 'Document is ready');
    } catch (error) {
      if (signal.aborted) {
        // Hand it back, so that the next server does not have to wait for the claim to end.
        await update(job, { status: 'pending', lockedAt: null, nextAttemptAt: new Date() });
      } else if (error instanceof AiError) {
        await postpone(job, error, log);
      } else {
        throw error;
      }
    }
  }

  /** No transaction is open while it waits. */
  async function waitForTurn(passages: number) {
    const wait = nextRequestAt - Date.now();
    if (wait > 0) await sleep(wait, undefined, { signal });
    nextRequestAt = Date.now() + (passages / passagesPerMinute) * 60_000;
  }

  async function postpone(job: Job, error: AiError, log: Logger) {
    const document = await withTenant(database, job.tenant_id, (tx) =>
      tx.document.findUnique({ where: { id: job.document_id } }),
    );
    if (!document) return;

    const attempts = document.attempts + 1;
    const giveUp = !error.temporary || attempts >= MAX_ATTEMPTS;
    log.warn({ reason: error.message, attempts, giveUp }, 'Document could not be processed');
    if (giveUp) {
      const reason = error.temporary ? GAVE_UP : REFUSED;
      await update(job, { status: 'failed', error: reason, attempts, lockedAt: null });
      return;
    }
    const backoff = firstDelayMs * 2 ** (attempts - 1);
    const delay = Math.min(Math.max(backoff, error.retryAfterMs ?? 0), MAX_DELAY_MS);
    // Other documents would meet the same problem, so they wait a little too.
    nextRequestAt = Math.max(nextRequestAt, Date.now() + firstDelayMs);
    await update(job, {
      status: 'pending',
      error: WAITING,
      attempts,
      lockedAt: null,
      nextAttemptAt: new Date(Date.now() + delay),
    });
  }

  /** The passages that have no vector yet. Null when the owner has deleted the document. */
  function loadNextBatch({ document_id: id, tenant_id: tenantId }: Job) {
    return withTenant(database, tenantId, (tx) =>
      tx.document.findUnique({
        where: { id },
        select: {
          filename: true,
          chunks: {
            where: { embeddingModel: null },
            orderBy: { position: 'asc' },
            take: BATCH_SIZE,
            select: { id: true, content: true },
          },
        },
      }),
    );
  }

  /** Saved after each request, so that no passage is sent twice after an interruption. */
  function saveBatch(job: Job, ids: string[], vectors: number[][]) {
    const values = vectors.map((vector) => JSON.stringify(vector));
    return withTenant(database, job.tenant_id, async (tx) => {
      await tx.$executeRaw`
        UPDATE document_chunks c
        SET embedding = v.value::vector, embedding_model = ${embeddings.model}
        FROM unnest(${ids}::uuid[], ${values}::text[]) AS v(id, value)
        WHERE c.id = v.id`;
      // Progress also renews the claim.
      await tx.document.updateMany({
        where: { id: job.document_id },
        data: { lockedAt: new Date(), attempts: 0, error: null },
      });
    });
  }

  /** Changes nothing when the document is gone. */
  function update(job: Job, data: Prisma.DocumentUpdateManyMutationInput) {
    return withTenant(database, job.tenant_id, (tx) =>
      tx.document.updateMany({ where: { id: job.document_id }, data }),
    );
  }

  return {
    /** Call it at startup and whenever a document starts to wait. */
    wake,
    /** Resolves when the current document has been handed back. */
    async stop() {
      stopping.abort();
      clearTimeout(timer);
      await running;
    },
  };
}
