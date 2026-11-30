-- Pasted bKash / Nagad "money received" messages, matched to payments by
-- transaction ID + amount for automatic verification. Additive only.
CREATE TABLE "payment_sms" (
    "id" SERIAL NOT NULL,
    "provider" "PaymentMethod" NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "sender_number" TEXT,
    "received_at" TIMESTAMP(3),
    "raw_text" TEXT NOT NULL,
    "payment_id" INTEGER,
    "matched_at" TIMESTAMP(3),
    "created_by" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_sms_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_sms_transaction_id_key" ON "payment_sms"("transaction_id");
CREATE UNIQUE INDEX "payment_sms_payment_id_key" ON "payment_sms"("payment_id");
CREATE INDEX "payment_sms_created_at_idx" ON "payment_sms"("created_at");

ALTER TABLE "payment_sms" ADD CONSTRAINT "payment_sms_payment_id_fkey"
  FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- No role gets it by default: Admin holds every permission automatically
-- (lib/rbac.ts) and gives it to people from Admin → Users / Roles.
INSERT INTO "permissions" ("key")
VALUES ('payments.sms_inbox')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
  FROM "roles" r, "permissions" p
 WHERE r."name" = 'Admin' AND p."key" = 'payments.sms_inbox'
ON CONFLICT DO NOTHING;
