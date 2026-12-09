-- 9 Dec 2026 — recurring monthly fixed costs. "Add month" posts one expense per
-- cost (ref_table 'fixed_costs', ref_id = fixed_costs.id).
CREATE TABLE "fixed_costs" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "category_id" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "wallet_id" INTEGER,
    "day_of_month" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by" INTEGER,
    "updated_by" INTEGER,

    CONSTRAINT "fixed_costs_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "fixed_costs" ADD CONSTRAINT "fixed_costs_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fixed_costs" ADD CONSTRAINT "fixed_costs_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
