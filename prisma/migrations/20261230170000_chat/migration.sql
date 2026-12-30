-- CreateEnum
CREATE TYPE "channel" AS ENUM ('web', 'telegram', 'messenger');

-- CreateEnum
CREATE TYPE "conversation_status" AS ENUM ('open', 'needs_human', 'closed');

-- CreateEnum
CREATE TYPE "message_role" AS ENUM ('customer', 'agent');

-- CreateEnum
CREATE TYPE "outcome" AS ENUM ('answered', 'conversation', 'handover');

-- CreateEnum
CREATE TYPE "handover_reason" AS ENUM ('not_in_documents', 'asked_for_human', 'not_supported', 'ai_unavailable');

-- CreateTable
CREATE TABLE "widgets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "public_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "welcome_message" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "allowed_origins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "widgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "channel" "channel" NOT NULL,
    "status" "conversation_status" NOT NULL DEFAULT 'open',
    "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "role" "message_role" NOT NULL,
    "content" TEXT NOT NULL,
    "outcome" "outcome",
    "handover_reason" "handover_reason",
    "model" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "latency_ms" INTEGER,
    "top_similarity" DOUBLE PRECISION,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_sources" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "document_name" TEXT NOT NULL,
    "page" INTEGER,
    "quoted_text" TEXT NOT NULL,

    CONSTRAINT "message_sources_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "widgets_tenant_id_key" ON "widgets"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "widgets_public_key_key" ON "widgets"("public_key");

-- CreateIndex
CREATE INDEX "conversations_tenant_id_last_message_at_idx" ON "conversations"("tenant_id", "last_message_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_tenant_id_id_key" ON "conversations"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "messages_tenant_id_conversation_id_created_at_idx" ON "messages"("tenant_id", "conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "messages_tenant_id_id_key" ON "messages"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "message_sources_tenant_id_message_id_position_key" ON "message_sources"("tenant_id", "message_id", "position");

-- AddForeignKey
ALTER TABLE "widgets" ADD CONSTRAINT "widgets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_sources" ADD CONSTRAINT "message_sources_tenant_id_message_id_fkey" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Tenant isolation ----------------------------------------------------------
-- Messages and their sources are never changed. They go only together with their business.
GRANT SELECT, INSERT ON "widgets", "conversations", "messages", "message_sources" TO app_user;
GRANT UPDATE ("title", "welcome_message", "color", "allowed_origins") ON "widgets" TO app_user;
GRANT UPDATE ("status", "last_message_at") ON "conversations" TO app_user;

ALTER TABLE "widgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "message_sources" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "widgets" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "conversations" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "messages" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "message_sources" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

-- A visitor of a website has only the public key of its widget. This runs with the owner's
-- rights and shows what that visitor may see, for one exact key.
CREATE FUNCTION find_widget(p_key text)
    RETURNS TABLE (tenant_id uuid, business_name text, title text, welcome_message text,
        color text, allowed_origins text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$
        SELECT w.tenant_id, t.name, w.title, w.welcome_message, w.color, w.allowed_origins
        FROM public.widgets w JOIN public.tenants t ON t.id = w.tenant_id
        WHERE w.public_key = p_key
    $$;

REVOKE ALL ON FUNCTION find_widget(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION find_widget(text) TO app_user;
