-- Vendor list + each product's usual vendor (purchase planner). Additive only.
CREATE TABLE "vendors" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by" INTEGER,
    "updated_by" INTEGER,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vendors_name_key" ON "vendors"("name");

ALTER TABLE "products" ADD COLUMN "vendor_id" INTEGER;

CREATE INDEX "products_vendor_id_idx" ON "products"("vendor_id");

ALTER TABLE "products" ADD CONSTRAINT "products_vendor_id_fkey"
    FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;
