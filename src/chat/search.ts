import type { EmbeddingProvider } from '../ai/embeddings.js';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';

export type FoundPassage = {
  id: string;
  document: string;
  page: number | null;
  text: string;
  /** From 0 to 1. */
  similarity: number;
};

const MAX_PASSAGES = 6;

/**
 * Finds the passages of one business that are closest to the question.
 *
 * A follow-up such as "and how much is it?" means nothing alone, so the search also runs with
 * the question before it. The better result of both counts.
 */
export function createSearch(database: Database, embeddings: EmbeddingProvider) {
  return async function search(
    tenantId: string,
    question: string,
    previousQuestion: string | undefined,
    signal: AbortSignal,
  ): Promise<FoundPassage[]> {
    const hasDocuments = await withTenant(database, tenantId, (tx) =>
      tx.document.findFirst({ where: { status: 'ready' }, select: { id: true } }),
    );
    if (!hasDocuments) return [];

    const texts = previousQuestion ? [question, `${previousQuestion}\n${question}`] : [question];
    const vectors = await embeddings.embedQuestions(texts, signal);
    const values = vectors.map((vector) => JSON.stringify(vector));
    // Compares with every passage. One business has few, so an index is not needed.
    return withTenant(
      database,
      tenantId,
      (tx) => tx.$queryRaw<FoundPassage[]>`
        SELECT c.id, d.filename AS document, c.page, c.content AS text,
          1 - min(c.embedding <=> q.value::vector) AS similarity
        FROM document_chunks c
        JOIN documents d ON d.tenant_id = c.tenant_id AND d.id = c.document_id
        CROSS JOIN unnest(${values}::text[]) AS q(value)
        WHERE d.status = 'ready' AND c.embedding_model = ${embeddings.model}
        GROUP BY c.id, d.filename
        ORDER BY similarity DESC
        LIMIT ${MAX_PASSAGES}`,
    );
  };
}

export type Search = ReturnType<typeof createSearch>;
