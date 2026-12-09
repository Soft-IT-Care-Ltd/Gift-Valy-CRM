-- 9 Dec 2026 — transport cost entered with a purchase (posted as its own
-- "Transportation Cost" expense, ref_table 'purchase_transport').
ALTER TABLE "purchases" ADD COLUMN "transport_cost" DECIMAL(12,2) NOT NULL DEFAULT 0;
