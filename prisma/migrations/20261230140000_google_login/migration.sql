-- AlterTable
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL,
ADD COLUMN     "email_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "google_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_google_id_key" ON "users"("google_id");


-- An account without any way to log in would be lost.
ALTER TABLE "users" ADD CONSTRAINT "users_password_or_google"
    CHECK ("password_hash" IS NOT NULL OR "google_id" IS NOT NULL);

-- Connecting Google to an account changes these two columns. The email, the password and the
-- tenant stay out of reach. The policy on "users" limits this to the tenant's own rows.
GRANT UPDATE ("google_id", "email_verified") ON "users" TO app_user;

-- Like find_login: runs with the owner's rights, for one exact Google account.
CREATE FUNCTION find_google_login(p_google_id text)
    RETURNS TABLE (user_id uuid, tenant_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$ SELECT u.id, u.tenant_id FROM public.users u WHERE u.google_id = p_google_id $$;

REVOKE ALL ON FUNCTION find_google_login(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION find_google_login(text) TO app_user;
