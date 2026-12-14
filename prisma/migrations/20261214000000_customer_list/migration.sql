-- 14 Dec 2026 — Customers section: the old Google order sheet and the Steadfast
-- export imported into their own tables (legacy_orders / courier_consignments,
-- never into orders: GV numbers stay CRM-made only), plus a follow-up call log.
-- Additive only: new columns have defaults, nothing is dropped or rewritten.


-- CreateEnum
CREATE TYPE "CustomerSource" AS ENUM ('STAFF', 'IMPORT');

-- CreateEnum
CREATE TYPE "CustomerImportKind" AS ENUM ('ORDER_SHEET', 'COURIER');

-- CreateEnum
CREATE TYPE "LegacyOrderStatus" AS ENUM ('CONFIRMED', 'DELIVERED', 'PARTLY_DELIVERED', 'CANCELLED', 'RETURNED', 'LEAD');

-- CreateEnum
CREATE TYPE "FollowUpOutcome" AS ENUM ('NO_ANSWER', 'CALL_BACK', 'INTERESTED', 'ORDERED', 'NOT_INTERESTED', 'WRONG_NUMBER');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "is_local" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "last_contacted_at" TIMESTAMP(3),
ADD COLUMN     "next_follow_up_at" DATE,
ADD COLUMN     "phone_needs_check" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "source" "CustomerSource" NOT NULL DEFAULT 'STAFF';

-- CreateTable
CREATE TABLE "customer_imports" (
    "id" SERIAL NOT NULL,
    "kind" "CustomerImportKind" NOT NULL,
    "file_name" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER,

    CONSTRAINT "customer_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legacy_orders" (
    "id" SERIAL NOT NULL,
    "import_id" INTEGER NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "source_tab" TEXT NOT NULL,
    "source_row" INTEGER NOT NULL,
    "order_date" DATE,
    "name_on_sheet" TEXT,
    "recipient_phone_bd" TEXT,
    "other_phones" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "product_name" TEXT,
    "quantity" INTEGER,
    "amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "advance_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cod_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "executive_name" TEXT,
    "occasion" TEXT,
    "sheet_status" TEXT,
    "sheet_consignment" TEXT,
    "consignment_id" TEXT,
    "status" "LegacyOrderStatus" NOT NULL,
    "sheet_derived_status" "LegacyOrderStatus" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legacy_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courier_consignments" (
    "consignment_id" TEXT NOT NULL,
    "import_id" INTEGER NOT NULL,
    "created_on" TIMESTAMP(3),
    "invoice" TEXT,
    "recipient_name" TEXT,
    "recipient_phone_bd" TEXT,
    "delivery_status" TEXT NOT NULL,
    "delivered_at" TIMESTAMP(3),
    "cod_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "courier_consignments_pkey" PRIMARY KEY ("consignment_id")
);

-- CreateTable
CREATE TABLE "customer_follow_ups" (
    "id" SERIAL NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "outcome" "FollowUpOutcome" NOT NULL,
    "note" TEXT,
    "next_follow_up_at" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "customer_follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "legacy_orders_customer_id_idx" ON "legacy_orders"("customer_id");

-- CreateIndex
CREATE INDEX "legacy_orders_recipient_phone_bd_idx" ON "legacy_orders"("recipient_phone_bd");

-- CreateIndex
CREATE INDEX "legacy_orders_consignment_id_idx" ON "legacy_orders"("consignment_id");

-- CreateIndex
CREATE INDEX "legacy_orders_order_date_idx" ON "legacy_orders"("order_date");

-- CreateIndex
CREATE INDEX "courier_consignments_recipient_phone_bd_idx" ON "courier_consignments"("recipient_phone_bd");

-- CreateIndex
CREATE INDEX "customer_follow_ups_customer_id_created_at_idx" ON "customer_follow_ups"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "customers_next_follow_up_at_idx" ON "customers"("next_follow_up_at");

-- AddForeignKey
ALTER TABLE "legacy_orders" ADD CONSTRAINT "legacy_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_follow_ups" ADD CONSTRAINT "customer_follow_ups_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_follow_ups" ADD CONSTRAINT "customer_follow_ups_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Permissions: customers.view (list, history, follow-up log) and
-- customers.import (upload the sheet / courier export). Admin holds every
-- permission automatically; Manager gets both, Team Leader gets view.
INSERT INTO "permissions" ("key")
VALUES ('customers.view'), ('customers.import')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
  FROM "roles" r, "permissions" p
 WHERE (r."name" = 'Manager' AND p."key" IN ('customers.view', 'customers.import'))
    OR (r."name" = 'TeamLeader' AND p."key" = 'customers.view')
ON CONFLICT DO NOTHING;
