-- CreateTable
CREATE TABLE "voice_recordings" (
    "tenant_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "mime_type" TEXT NOT NULL,
    "audio" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_recordings_pkey" PRIMARY KEY ("tenant_id","message_id")
);

-- CreateIndex
CREATE INDEX "voice_recordings_created_at_idx" ON "voice_recordings"("created_at");

-- AddForeignKey
ALTER TABLE "voice_recordings" ADD CONSTRAINT "voice_recordings_tenant_id_message_id_fkey" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Tenant isolation ----------------------------------------------------------
-- The API adds and plays recordings. Only the function below deletes them.
GRANT SELECT, INSERT ON "voice_recordings" TO app_user;
ALTER TABLE "voice_recordings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "voice_recordings" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

-- Removes the recordings of every business after 30 days. Their text stays in the message.
CREATE FUNCTION delete_old_voice() RETURNS void
    LANGUAGE sql VOLATILE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$ DELETE FROM public.voice_recordings WHERE created_at < now() - interval '30 days' $$;

REVOKE ALL ON FUNCTION delete_old_voice() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_old_voice() TO app_user;
