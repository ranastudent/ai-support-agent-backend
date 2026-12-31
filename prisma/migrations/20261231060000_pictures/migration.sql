-- CreateTable
CREATE TABLE "pictures" (
    "tenant_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "mime_type" TEXT NOT NULL,
    "image" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pictures_pkey" PRIMARY KEY ("tenant_id","message_id")
);

-- CreateIndex
CREATE INDEX "pictures_created_at_idx" ON "pictures"("created_at");

-- AddForeignKey
ALTER TABLE "pictures" ADD CONSTRAINT "pictures_tenant_id_message_id_fkey" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Tenant isolation ----------------------------------------------------------
-- The API adds and shows pictures. Only the function below deletes them.
GRANT SELECT, INSERT ON "pictures" TO app_user;
ALTER TABLE "pictures" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pictures" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

-- Removes the pictures of every business after 30 days. What they showed stays in the message.
CREATE FUNCTION delete_old_pictures() RETURNS void
    LANGUAGE sql VOLATILE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$ DELETE FROM public.pictures WHERE created_at < now() - interval '30 days' $$;

REVOKE ALL ON FUNCTION delete_old_pictures() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_old_pictures() TO app_user;
