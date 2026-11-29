-- 29 Nov 2026 — courier.ship: the Packing queue's courier steps (send PACKED
-- orders to Steadfast, follow them with the courier, receive returns) for the
-- Packing / Operations team, who have no Orders-page access. Data only.
-- Granted to Packing and Manager (Manager already does this from the Orders
-- page); Admin holds every permission automatically (lib/rbac.ts).
INSERT INTO "permissions" ("key")
VALUES ('courier.ship')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
  FROM "roles" r, "permissions" p
 WHERE r."name" IN ('Packing', 'Manager') AND p."key" = 'courier.ship'
ON CONFLICT DO NOTHING;
