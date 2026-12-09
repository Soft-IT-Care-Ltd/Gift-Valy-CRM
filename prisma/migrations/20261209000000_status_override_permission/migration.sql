-- 9 Dec 2026 — orders.status_override: Admin moves an order from any status to
-- any status (reason required). Data only. Admin holds every permission row
-- automatically (lib/rbac.ts); nobody else is granted it by default.
INSERT INTO "permissions" ("key")
VALUES ('orders.status_override')
ON CONFLICT ("key") DO NOTHING;
