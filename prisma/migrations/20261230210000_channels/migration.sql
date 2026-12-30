-- CreateEnum
CREATE TYPE "event_status" AS ENUM ('pending', 'processing', 'done', 'failed');

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "connection_id" UUID,
ADD COLUMN     "external_user_id" TEXT;

-- CreateTable
CREATE TABLE "channel_connections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "channel" "channel" NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "encrypted_secret" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "external_user_id" TEXT NOT NULL,
    "text" TEXT,
    "status" "event_status" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "channel_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "channel_connections_tenant_id_id_key" ON "channel_connections"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_connections_channel_external_id_key" ON "channel_connections"("channel", "external_id");

-- CreateIndex
CREATE INDEX "channel_events_status_created_at_idx" ON "channel_events"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "channel_events_connection_id_external_event_id_key" ON "channel_events"("connection_id", "external_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_tenant_id_connection_id_external_user_id_key" ON "conversations"("tenant_id", "connection_id", "external_user_id");

-- AddForeignKey
ALTER TABLE "channel_connections" ADD CONSTRAINT "channel_connections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_events" ADD CONSTRAINT "channel_events_tenant_id_connection_id_fkey" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "channel_connections"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;



-- Tenant isolation ----------------------------------------------------------
GRANT SELECT, INSERT, DELETE ON "channel_connections" TO app_user;
GRANT UPDATE ("name", "encrypted_secret") ON "channel_connections" TO app_user;
GRANT SELECT, INSERT ON "channel_events" TO app_user;
GRANT UPDATE ("status", "text", "locked_at") ON "channel_events" TO app_user;

ALTER TABLE "channel_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "channel_events" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "channel_connections" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "channel_events" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

-- A webhook has no login. Its address holds the random id of the connection, and the API checks
-- the signature with the encrypted secret before it uses the tenant.
CREATE FUNCTION find_channel_connection(p_id uuid)
    RETURNS TABLE (tenant_id uuid, channel public.channel, external_id text, encrypted_secret text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$
        SELECT c.tenant_id, c.channel, c.external_id, c.encrypted_secret
        FROM public.channel_connections c WHERE c.id = p_id
    $$;

-- Gives the runner the next message of any tenant. The messages of one customer are answered one
-- after another. A claim ends after two minutes, in case the server stopped in between.
CREATE FUNCTION claim_channel_event()
    RETURNS TABLE (event_id uuid, tenant_id uuid)
    LANGUAGE sql VOLATILE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$
        UPDATE public.channel_events AS claimed
        SET status = 'processing', locked_at = now(), attempts = claimed.attempts + 1
        WHERE claimed.id = (
            SELECT e.id FROM public.channel_events e
            WHERE (e.status = 'pending'
                OR (e.status = 'processing' AND e.locked_at < now() - interval '2 minutes'))
                AND NOT EXISTS (
                    SELECT 1 FROM public.channel_events earlier
                    WHERE earlier.connection_id = e.connection_id
                        AND earlier.external_user_id = e.external_user_id
                        AND earlier.status IN ('pending', 'processing')
                        AND (earlier.created_at, earlier.id) < (e.created_at, e.id))
            ORDER BY e.created_at
            LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        RETURNING claimed.id, claimed.tenant_id
    $$;

REVOKE ALL ON FUNCTION find_channel_connection(uuid), claim_channel_event() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION find_channel_connection(uuid), claim_channel_event() TO app_user;
