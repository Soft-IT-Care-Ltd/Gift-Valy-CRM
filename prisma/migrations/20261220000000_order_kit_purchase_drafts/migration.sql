-- CreateTable
CREATE TABLE "purchase_extra_items" (
    "id" SERIAL NOT NULL,
    "purchase_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unit_cost" DECIMAL(12,2) NOT NULL,
    "line_total" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "purchase_extra_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_drafts" (
    "id" SERIAL NOT NULL,
    "title" TEXT,
    "supplier_name" TEXT NOT NULL DEFAULT '',
    "purchase_date" DATE,
    "notes" TEXT,
    "lines" JSONB NOT NULL,
    "extras" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by" INTEGER,
    "updated_by" INTEGER,

    CONSTRAINT "purchase_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_extra_items_purchase_id_idx" ON "purchase_extra_items"("purchase_id");

-- CreateIndex
CREATE INDEX "purchase_drafts_updated_at_idx" ON "purchase_drafts"("updated_at");

-- AddForeignKey
ALTER TABLE "purchase_extra_items" ADD CONSTRAINT "purchase_extra_items_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 20 Dec 2026 — the order's own Photo card / Wishing card (source_key
-- 'ORDER#1') comes from neither a product nor a package. Every other kit
-- still comes from exactly one of the two.
ALTER TABLE "order_print_kits" DROP CONSTRAINT "order_print_kits_one_source";
ALTER TABLE "order_print_kits" ADD CONSTRAINT "order_print_kits_one_source" CHECK (
  CASE
    WHEN "source_key" = 'ORDER#1' THEN "product_id" IS NULL AND "package_id" IS NULL
    ELSE ("product_id" IS NULL) <> ("package_id" IS NULL)
  END
);
