-- CreateEnum
CREATE TYPE "chat_form" AS ENUM ('order', 'ticket');

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('processing', 'shipped', 'delivered', 'cancelled');

-- CreateEnum
CREATE TYPE "ticket_status" AS ENUM ('open', 'closed');

-- AlterEnum
ALTER TYPE "handover_reason" ADD VALUE 'daily_limit';

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "form" "chat_form",
ADD COLUMN     "form_value" TEXT,
ADD COLUMN     "order_id" UUID;

-- CreateTable
CREATE TABLE "tool_calls" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "problem" TEXT,

    CONSTRAINT "tool_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "status" "order_status" NOT NULL,
    "items" TEXT NOT NULL,
    "total_taka" INTEGER NOT NULL,
    "expected_on" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "message" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "status" "ticket_status" NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_daily" (
    "tenant_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "answers" INTEGER NOT NULL DEFAULT 0,
    "ai_requests" INTEGER NOT NULL DEFAULT 0,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "usage_daily_pkey" PRIMARY KEY ("tenant_id","date")
);

-- CreateIndex
CREATE UNIQUE INDEX "tool_calls_tenant_id_message_id_position_key" ON "tool_calls"("tenant_id", "message_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "orders_tenant_id_number_key" ON "orders"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "orders_tenant_id_id_key" ON "orders"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "tickets_tenant_id_created_at_idx" ON "tickets"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "tickets_tenant_id_conversation_id_idx" ON "tickets"("tenant_id", "conversation_id");

-- CreateIndex
CREATE INDEX "usage_daily_date_idx" ON "usage_daily"("date");

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "orders"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_tenant_id_message_id_fkey" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_daily" ADD CONSTRAINT "usage_daily_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Tenant isolation ----------------------------------------------------------
GRANT SELECT, INSERT ON "orders", "tickets", "tool_calls" TO app_user;
GRANT UPDATE ("status") ON "tickets" TO app_user;
-- Only `claim_answer` may count answers, so the API cannot lower the number.
GRANT SELECT ON "usage_daily" TO app_user;
GRANT UPDATE ("ai_requests", "input_tokens", "output_tokens") ON "usage_daily" TO app_user;

ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tickets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tool_calls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usage_daily" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "orders" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "tickets" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "tool_calls" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());
CREATE POLICY tenant_isolation ON "usage_daily" TO app_user
    USING ("tenant_id" = current_tenant_id()) WITH CHECK ("tenant_id" = current_tenant_id());

-- Counts one answer of the current tenant, unless its own limit or the limit of the whole app is
-- reached. It runs with the owner's rights, because the second limit needs the rows of all
-- tenants. It returns only true or false. The lock stops two answers from both being the last one.
CREATE FUNCTION claim_answer(p_app_limit integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $$
    DECLARE
        v_tenant uuid := public.current_tenant_id();
        v_today date := (now() AT TIME ZONE 'UTC')::date;
        v_app bigint;
        v_own bigint;
        v_cap integer;
    BEGIN
        SELECT daily_answer_cap INTO v_cap FROM public.tenants WHERE id = v_tenant;
        IF v_cap IS NULL THEN RETURN false; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('claim_answer'));
        SELECT coalesce(sum(answers), 0), coalesce(sum(answers) FILTER (WHERE tenant_id = v_tenant), 0)
            INTO v_app, v_own FROM public.usage_daily WHERE date = v_today;
        IF v_app >= p_app_limit OR v_own >= v_cap THEN RETURN false; END IF;
        INSERT INTO public.usage_daily AS u (tenant_id, date, answers) VALUES (v_tenant, v_today, 1)
            ON CONFLICT (tenant_id, date) DO UPDATE SET answers = u.answers + 1;
        RETURN true;
    END
    $$;

REVOKE ALL ON FUNCTION claim_answer(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_answer(integer) TO app_user;
