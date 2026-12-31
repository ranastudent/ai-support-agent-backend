import { createHash } from 'node:crypto';
import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import type { Document } from '../generated/prisma/client.js';
import type { Extracted } from './extract.js';
import type { FileType } from './file.js';
import { MAX_DOCUMENTS, problem } from './problems.js';
import type { DocumentInfo } from './schemas.js';

type Upload = { filename: string; type: FileType; bytes: Uint8Array };
type Extract = (type: FileType, bytes: Uint8Array) => Promise<Extracted>;

/** The answers that the owner wrote have their own page. */
const onlyFiles = { type: { not: 'answer' } } as const;

export function createDocumentService(database: Database, extract: Extract) {
  return {
    list(tenantId: string): Promise<DocumentInfo[]> {
      return withTenant(database, tenantId, async (tx) => {
        const documents = await tx.document.findMany({
          where: onlyFiles,
          orderBy: { createdAt: 'desc' },
        });
        return documents.map(toInfo);
      });
    },

    /** Reads the file and stores its text. The job runner does the rest. */
    async add(tenantId: string, { filename, type, bytes }: Upload): Promise<DocumentInfo> {
      const contentHash = createHash('sha256').update(bytes).digest('hex');
      await withTenant(database, tenantId, (tx) => checkRoom(tx, contentHash));
      const { pageCount, passages } = await extract(type, bytes);

      return withTenant(database, tenantId, async (tx) => {
        // Uploads of one tenant take turns here, so two at once cannot both pass the check.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${tenantId}, 0))`;
        await checkRoom(tx, contentHash);
        const document = await tx.document.create({
          data: { tenantId, filename, type, contentHash, pageCount },
        });
        await tx.documentChunk.createMany({
          data: passages.map(({ page, text, tokenCount }, position) => ({
            tenantId,
            documentId: document.id,
            position,
            page,
            content: text,
            tokenCount,
          })),
        });
        return toInfo(document);
      });
    },

    retry(tenantId: string, id: string): Promise<DocumentInfo> {
      return withTenant(database, tenantId, async (tx) => {
        const { count } = await tx.document.updateMany({
          where: { id, status: 'failed', ...onlyFiles },
          data: { status: 'pending', error: null, attempts: 0, nextAttemptAt: new Date() },
        });
        const document = await tx.document.findUnique({ where: { id, ...onlyFiles } });
        if (!document) throw problem('document_not_found');
        if (count === 0) throw problem('document_not_failed');
        return toInfo(document);
      });
    },

    async remove(tenantId: string, id: string): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.document.deleteMany({ where: { id, ...onlyFiles } }),
      );
      if (count === 0) throw problem('document_not_found');
    },
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;

async function checkRoom(tx: TenantTransaction, contentHash: string) {
  if (await tx.document.findFirst({ where: { contentHash } })) throw problem('already_uploaded');
  if ((await tx.document.count({ where: onlyFiles })) >= MAX_DOCUMENTS)
    throw problem('document_limit');
}

function toInfo(document: Document): DocumentInfo {
  const { id, filename, type, status, pageCount, error, createdAt } = document;
  if (type === 'answer') throw problem('document_not_found');
  return { id, filename, type, status, pageCount, error, createdAt: createdAt.toISOString() };
}
