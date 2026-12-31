import { createHash } from 'node:crypto';
import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import { createPassages } from '../documents/passages.js';
import { Prisma, type Document } from '../generated/prisma/client.js';
import { HttpError } from '../http/errors.js';
import type { TaughtAnswer, TeachInput, Teaching } from './schemas.js';

export const MAX_ANSWERS = 200;
const MAX_QUESTIONS_SHOWN = 50;

const notFound = () => new HttpError(404, 'answer_not_found', 'This answer does not exist.');

type Asked = { id: string; question: string; times: number; conversationId: string; askedAt: Date };

/**
 * Lets the owner answer what the agent could not. An answer is a small document whose name is the
 * question, so the search, the quotes and the job runner need nothing new.
 */
export function createTeachingService(database: Database) {
  return {
    list(tenantId: string): Promise<Teaching> {
      return withTenant(database, tenantId, async (tx) => {
        const answers = await tx.document.findMany({
          where: { type: 'answer' },
          orderBy: { createdAt: 'desc' },
          include: { chunks: { orderBy: { position: 'asc' }, select: { content: true } } },
        });
        const unanswered = await tx.$queryRaw<Asked[]>`
          WITH asked AS (${unansweredQuestions})
          SELECT (array_agg(id ORDER BY asked_at DESC))[1] AS id,
            (array_agg(question ORDER BY asked_at DESC))[1] AS question,
            (array_agg(conversation_id ORDER BY asked_at DESC))[1] AS "conversationId",
            count(*)::int AS times, max(asked_at) AS "askedAt"
          FROM asked GROUP BY same ORDER BY max(asked_at) DESC LIMIT ${MAX_QUESTIONS_SHOWN}`;
        return {
          unanswered: unanswered.map(({ askedAt, ...row }) => ({
            ...row,
            askedAt: askedAt.toISOString(),
          })),
          answers: answers.map(({ chunks, ...document }) =>
            toAnswer(document, chunks.map(({ content }) => content).join('\n\n')),
          ),
        };
      });
    },

    /** Saves an answer. The job runner makes it searchable. */
    teach(tenantId: string, input: TeachInput, unansweredId?: string): Promise<TaughtAnswer> {
      return withTenant(database, tenantId, async (tx) => {
        const saved = await saveAnswer(tx, tenantId, input);
        if (unansweredId) await review(tx, unansweredId);
        return saved;
      });
    },

    /** A new document takes the place of the old one, so the runner never mixes the two. */
    change(tenantId: string, id: string, input: TeachInput): Promise<TaughtAnswer> {
      return withTenant(database, tenantId, async (tx) => {
        const { count } = await tx.document.deleteMany({ where: { id, type: 'answer' } });
        if (count === 0) throw notFound();
        return saveAnswer(tx, tenantId, input);
      });
    },

    async remove(tenantId: string, id: string): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.document.deleteMany({ where: { id, type: 'answer' } }),
      );
      if (count === 0) throw notFound();
    },

    /** Takes a question off the list without an answer. */
    async dismiss(tenantId: string, unansweredId: string): Promise<void> {
      const count = await withTenant(database, tenantId, (tx) => review(tx, unansweredId));
      if (count === 0) {
        throw new HttpError(404, 'question_not_found', 'This question is not on the list.');
      }
    },
  };
}

export type TeachingService = ReturnType<typeof createTeachingService>;

/**
 * Replies in which the agent did not know the answer, each with the message before it. `same` is
 * equal for questions that differ only in case, spaces and the marks at the end.
 */
const unansweredQuestions = Prisma.sql`
    SELECT reply.id, reply.conversation_id, question.content AS question,
      question.created_at AS asked_at,
      lower(trim(regexp_replace(question.content, '[\\s?!.।]+', ' ', 'g'))) AS same
    FROM messages reply
    CROSS JOIN LATERAL (
      SELECT content, created_at FROM messages
      WHERE tenant_id = reply.tenant_id AND conversation_id = reply.conversation_id
        AND role = 'customer' AND created_at < reply.created_at
      ORDER BY created_at DESC LIMIT 1
    ) question
    WHERE reply.handover_reason IN ('not_in_documents', 'not_supported')
      AND reply.reviewed_at IS NULL`;

/** Also takes equal questions of other customers off the list. */
function review(tx: TenantTransaction, unansweredId: string): Promise<number> {
  return tx.$executeRaw`
    WITH asked AS (${unansweredQuestions})
    UPDATE messages SET reviewed_at = now()
    WHERE id IN (
      SELECT id FROM asked WHERE same = (SELECT same FROM asked WHERE id = ${unansweredId}::uuid)
    )`;
}

async function saveAnswer(
  tx: TenantTransaction,
  tenantId: string,
  { question, answer }: TeachInput,
): Promise<TaughtAnswer> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${tenantId}, 0))`;
  const contentHash = createHash('sha256').update(`answer:${question.toLowerCase()}`).digest('hex');
  if (await tx.document.findFirst({ where: { contentHash }, select: { id: true } })) {
    throw new HttpError(409, 'already_taught', 'You have already answered this question below.');
  }
  if ((await tx.document.count({ where: { type: 'answer' } })) >= MAX_ANSWERS) {
    throw new HttpError(409, 'answer_limit', `You can teach ${MAX_ANSWERS} answers.`);
  }
  const document = await tx.document.create({
    data: { tenantId, filename: question, type: 'answer', contentHash },
  });
  const passages = createPassages([{ page: null, text: answer }]);
  await tx.documentChunk.createMany({
    data: passages.map(({ text, tokenCount }, position) => ({
      tenantId,
      documentId: document.id,
      position,
      content: text,
      tokenCount,
    })),
  });
  return toAnswer(document, passages.map(({ text }) => text).join('\n\n'));
}

function toAnswer(document: Document, answer: string): TaughtAnswer {
  const { id, filename, status, error, createdAt } = document;
  return { id, question: filename, answer, status, error, createdAt: createdAt.toISOString() };
}
