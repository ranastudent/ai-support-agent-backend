-- CreateEnum
CREATE TYPE "document_type" AS ENUM ('pdf', 'text', 'markdown', 'csv');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('pending', 'processing', 'ready', 'failed');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "type" "document_type" NOT NULL,
    "content_hash" TEXT NOT NULL,
    "page_count" INTEGER,
    "status" "document_status" NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_at" TIMESTAMPTZ(3),
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "page" INTEGER,
    "content" TEXT NOT NULL,
    "token_count" INTEGER NOT NULL,
    "embedding" vector(768),
    "embedding_model" TEXT,

    CONSTRAINT "document_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_tenant_id_content_hash_key" ON "documents"("tenant_id", "content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "documents_tenant_id_id_key" ON "documents"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_chunks_tenant_id_document_id_position_key" ON "document_chunks"("tenant_id", "document_id", "position");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A vector is useless without knowing which model made it.
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_embedding_has_model"
    CHECK (("embedding" IS NULL) = ("embedding_model" IS NULL));

-- Tenant isolation ----------------------------------------------------------
-- Passages are deleted only together with their document, by the foreign key.
GRANT SELECT, INSERT, DELETE ON "documents" TO app_user;
GRANT UPDATE ("status", "error", "attempts", "locked_at", "next_attempt_at") ON "documents" TO app_user;
GRANT SELECT, INSERT ON "document_chunks" TO app_user;
GRANT UPDATE ("embedding", "embedding_model") ON "document_chunks" TO app_user;

ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_chunks" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "documents" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "document_chunks" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

-- When a document can be claimed: a waiting one at its time, and one whose worker has been
-- silent for five minutes, for example because the server was stopped.
CREATE FUNCTION document_due_at(d "documents") RETURNS timestamptz
    LANGUAGE sql STABLE
    SET search_path = pg_catalog, pg_temp
    AS $$ SELECT CASE d.status
        WHEN 'pending' THEN d.next_attempt_at
        WHEN 'processing' THEN d.locked_at + interval '5 minutes'
    END $$;

-- The job runner works for all tenants. The next two functions run with the owner's rights
-- and show it only which document is next, and when. The rest goes through the policies.
CREATE FUNCTION claim_document()
    RETURNS TABLE (document_id uuid, tenant_id uuid)
    LANGUAGE sql VOLATILE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$
        UPDATE public.documents AS claimed SET status = 'processing', locked_at = now()
        WHERE claimed.id = (
            SELECT d.id FROM public.documents d
            WHERE public.document_due_at(d) <= now()
            ORDER BY public.document_due_at(d), d.created_at
            LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        RETURNING claimed.id, claimed.tenant_id
    $$;

CREATE FUNCTION next_document_due() RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$ SELECT min(public.document_due_at(d)) FROM public.documents d $$;

REVOKE ALL ON FUNCTION claim_document(), next_document_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_document(), next_document_due() TO app_user;
