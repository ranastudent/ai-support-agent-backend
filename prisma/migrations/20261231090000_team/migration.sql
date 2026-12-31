-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('owner', 'manager', 'staff');

-- AlterTable
-- Every account so far is the owner of its business. A new one must say what it is.
ALTER TABLE "users" ADD COLUMN "name" TEXT,
ADD COLUMN "role" "user_role" NOT NULL DEFAULT 'owner';
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" "user_role" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_tenant_id_idx" ON "invitations"("tenant_id");

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Nobody becomes an owner through a link.
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_no_owner" CHECK ("role" <> 'owner');

-- Tenant isolation ----------------------------------------------------------
GRANT SELECT, INSERT, DELETE ON "invitations" TO app_user;
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invitations" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

-- The owner changes and removes members. The owner's own row goes only with the whole business.
GRANT UPDATE ("role"), DELETE ON "users" TO app_user;
CREATE POLICY owner_stays ON "users" AS RESTRICTIVE FOR DELETE TO app_user
    USING ("role" <> 'owner');
