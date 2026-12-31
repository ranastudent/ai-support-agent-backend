-- AlterEnum
ALTER TYPE "order_status" ADD VALUE 'new' BEFORE 'processing';
ALTER TYPE "chat_form" ADD VALUE 'purchase';

-- An order from the chat has a phone number and an address, but no email.
ALTER TABLE "orders" ALTER COLUMN "email" DROP NOT NULL,
    ADD COLUMN "address" TEXT,
    ADD COLUMN "delivery_taka" INTEGER;

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_taka" INTEGER NOT NULL CHECK ("price_taka" >= 0),
    "in_stock" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_settings" (
    "tenant_id" UUID NOT NULL,
    "takes_orders" BOOLEAN NOT NULL DEFAULT false,
    "delivery_areas" JSONB NOT NULL DEFAULT '[]',
    "free_delivery_from" INTEGER,
    "next_order" INTEGER NOT NULL DEFAULT 1001,

    CONSTRAINT "shop_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "products_tenant_id_name_key" ON "products"("tenant_id", "name");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_settings" ADD CONSTRAINT "shop_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Tenant isolation ----------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON "products" TO app_user;
GRANT SELECT, INSERT, UPDATE ON "shop_settings" TO app_user;
GRANT UPDATE ("status", "expected_on") ON "orders" TO app_user;

ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "products" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

ALTER TABLE "shop_settings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shop_settings" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
