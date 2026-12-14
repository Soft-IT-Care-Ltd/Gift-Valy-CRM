// RBAC seed data & types — SPEC §2.
// Permissions are granular strings; the per-role sets below are the SEED matrix.
// Admin can edit the matrix per role and grant/revoke per-user overrides at runtime.

export const ROLE_NAMES = [
  "Admin",
  "Manager",
  "TeamLeader",
  "SalesExecutive",
  "Packing",
  "Accounts",
] as const;

export type RoleName = (typeof ROLE_NAMES)[number];

export const ROLE_LABELS: Record<RoleName, string> = {
  Admin: "Admin / Owner",
  Manager: "Manager",
  TeamLeader: "Team Leader",
  SalesExecutive: "Sales Executive",
  Packing: "Packing / Operations",
  Accounts: "Accounts",
};

export interface PermissionDef {
  key: string;
  label: string;
  group: string;
}

export const PERMISSION_DEFS: PermissionDef[] = [
  // Leads
  { key: "leads.create", label: "Create leads", group: "Leads" },
  { key: "leads.bulk", label: "Bulk daily lead counts", group: "Leads" },
  { key: "leads.view_own", label: "View own leads", group: "Leads" },
  { key: "leads.view_team", label: "View team leads", group: "Leads" },
  { key: "leads.view_all", label: "View all leads", group: "Leads" },
  { key: "leads.edit", label: "Edit leads", group: "Leads" },
  { key: "leads.reassign", label: "Reassign leads", group: "Leads" },
  // Orders
  { key: "orders.create", label: "Create orders", group: "Orders" },
  { key: "orders.view_own", label: "View own orders", group: "Orders" },
  { key: "orders.view_team", label: "View team orders", group: "Orders" },
  { key: "orders.view_all", label: "View all orders", group: "Orders" },
  { key: "orders.edit", label: "Edit orders", group: "Orders" },
  { key: "orders.approve_edit", label: "Approve order edits", group: "Orders" },
  { key: "orders.cancel", label: "Cancel orders", group: "Orders" },
  { key: "orders.trash", label: "Trash & restore orders", group: "Orders" },
  // ROUND3 W-6 — hand a website order (still a draft) to a Sales Executive. A
  // Team Leader without orders.view_all works inside their own team.
  { key: "orders.assign", label: "Assign website orders", group: "Orders" },
  // CORRECTIONS Orders §R5 — manual courier-stage overrides (correct a status by
  // hand when Steadfast is wrong) + trash from ANY status. Seeded to Admin only
  // (the RBAC layer grants Admin every permission row); grant to others per user.
  {
    key: "orders.courier_override",
    label: "Manual courier status overrides",
    group: "Orders",
  },
  // 9 Dec 2026 — Admin moves an order from ANY status to ANY status (a reason is
  // required; stock and the shipment follow). Admin only (lib/rbac.ts gives
  // Admin every permission row); grant to others per user.
  {
    key: "orders.status_override",
    label: "Change order status freely (any → any)",
    group: "Orders",
  },
  { key: "orders.pack", label: "Packing queue & mark packed", group: "Orders" },
  { key: "invoice.generate", label: "Generate invoices", group: "Orders" },
  // ROUND3 R3-3 — open/print existing invoices (single + bulk half-A4). Within
  // the person's order scope; together with orders.pack it also covers every
  // order in the Packing queue's statuses (lib/invoice-access.ts). Generating
  // a new invoice version stays with invoice.generate.
  { key: "invoice.print", label: "Print invoices", group: "Orders" },
  // PHOTO_PRINT.md PP-5 — the Customize Chocolate Box photos + wishing cards.
  // print.edit works until the order is closed — delivered/cancelled/returned (Admin/Manager any time);
  // print.settings covers card designs + messages — print sizes and layouts
  // stay on settings.manage (Admin).
  { key: "print.edit", label: "Upload gift photos & choose cards", group: "Gift print" },
  { key: "print.print", label: "Print gift photos & cards", group: "Gift print" },
  { key: "print.settings", label: "Manage card designs & messages", group: "Gift print" },
  // Money
  { key: "payments.create", label: "Record payments", group: "Money" },
  { key: "payments.verify", label: "Verify payments", group: "Money" },
  // Paste the company's bKash/Nagad "money received" messages; a matching
  // payment verifies itself. Admin only until granted to someone.
  { key: "payments.sms_inbox", label: "Paste payment SMS (auto-verify)", group: "Money" },
  { key: "wallets.manage", label: "Manage wallets (company accounts)", group: "Money" },
  { key: "expenses.create", label: "Record expenses", group: "Money" },
  { key: "purchases.create", label: "Purchase entry", group: "Money" },
  // Catalog
  { key: "catalog.view", label: "View catalog (products & packages)", group: "Catalog" },
  { key: "catalog.manage", label: "Manage catalog (categories, products, packages)", group: "Catalog" },
  // ROUND3 W-7 — the website's home page manager (sections, banners, draft →
  // preview → publish). Settings → Website itself stays on settings.manage.
  { key: "website.home", label: "Manage the website home page", group: "Catalog" },
  // Stock
  { key: "stock.view", label: "View stock (read)", group: "Stock" },
  { key: "stock.adjust", label: "Adjust stock", group: "Stock" },
  // Courier — return approval was removed in C6: the Packaging team's
  // receive-time inspection (orders.pack) IS the approval (CORRECTIONS §6n).
  { key: "courier.manage", label: "Manage courier & shipments", group: "Courier" },
  // 29 Nov 2026 — the Packing queue's courier steps: send PACKED orders to
  // Steadfast, follow them while with the courier (sync now) and see returns.
  // No cost fields (the send dialog's courier-cost estimate stays with
  // courier.manage / cost roles) and no Orders-page access.
  {
    key: "courier.ship",
    label: "Courier entry & tracking from the Packing queue",
    group: "Courier",
  },
  // Customers — 14 Dec 2026: the follow-up call list built from the old
  // order sheet + courier export (amounts spent are sales totals, not costs).
  { key: "customers.view", label: "Customer list & follow-up calls", group: "Customers" },
  { key: "customers.import", label: "Import old order sheet / courier export", group: "Customers" },
  // Reports
  { key: "reports.own", label: "Own reports", group: "Reports" },
  { key: "reports.team", label: "Team reports", group: "Reports" },
  { key: "reports.all", label: "All reports", group: "Reports" },
  { key: "reports.pnl", label: "P&L / costing reports", group: "Reports" },
  // Targets
  { key: "targets.view_own", label: "View own target", group: "Targets" },
  { key: "targets.view_team", label: "View team targets", group: "Targets" },
  { key: "targets.manage", label: "Set targets & rewards", group: "Targets" },
  // Attendance
  { key: "attendance.own", label: "Own check-in / check-out", group: "Attendance" },
  { key: "attendance.view_all", label: "View all attendance", group: "Attendance" },
  // Admin
  { key: "users.manage", label: "Manage users & teams", group: "Admin" },
  { key: "settings.manage", label: "Manage settings", group: "Admin" },
  { key: "audit.view", label: "View audit log", group: "Admin" },
  { key: "dashboard.owner", label: "Owner dashboard", group: "Admin" },
  // FUNNEL_LINER.md GV-8 — the Funnel Liner bill (amounts, invoices, how to
  // pay). Admin + Accounts only; nobody else ever receives an amount.
  { key: "billing.view", label: "View the Funnel Liner bill", group: "Admin" },
];

export const ALL_PERMISSION_KEYS = PERMISSION_DEFS.map((p) => p.key);

// Seed permission matrix per SPEC §2.1 / §2.2.
// Manager: all operational modules + reports; NO user-role editing; P&L only if
// Admin enables it later from the matrix UI (so reports.pnl is NOT seeded).
// SalesExecutive: *.view_own + *.create only — never costs/profit/others' data.
export const ROLE_MATRIX: Record<RoleName, string[]> = {
  Admin: ALL_PERMISSION_KEYS,
  Manager: [
    "leads.create", "leads.bulk", "leads.view_own", "leads.view_team", "leads.view_all",
    "leads.edit", "leads.reassign",
    "orders.create", "orders.view_own", "orders.view_team", "orders.view_all",
    "orders.edit", "orders.approve_edit", "orders.cancel", "orders.trash",
    "orders.pack", "orders.assign",
    "invoice.generate", "invoice.print",
    "print.edit", "print.print", "print.settings",
    "payments.create", "payments.verify", "wallets.manage",
    "expenses.create", "purchases.create",
    "catalog.view", "catalog.manage", "website.home",
    "stock.view", "stock.adjust",
    "courier.manage", "courier.ship",
    "customers.view", "customers.import",
    "reports.own", "reports.team", "reports.all",
    "targets.view_own", "targets.view_team", "targets.manage",
    "attendance.own", "attendance.view_all",
  ],
  TeamLeader: [
    "leads.create", "leads.bulk", "leads.view_own", "leads.view_team", "leads.edit", "leads.reassign",
    "orders.create", "orders.view_own", "orders.view_team", "orders.approve_edit",
    "orders.assign",
    "invoice.generate", "invoice.print",
    "print.edit",
    "payments.create",
    "catalog.view",
    "customers.view",
    "reports.own", "reports.team",
    "targets.view_own", "targets.view_team",
    "attendance.own",
  ],
  SalesExecutive: [
    "leads.create", "leads.view_own",
    "orders.create", "orders.view_own",
    "invoice.generate", "invoice.print",
    "print.edit",
    "payments.create",
    "catalog.view",
    "reports.own",
    "targets.view_own",
    "attendance.own",
  ],
  Packing: [
    "orders.pack",
    "courier.ship",
    "invoice.print",
    "print.print",
    "catalog.view",
    "stock.view",
    "attendance.own",
  ],
  Accounts: [
    "payments.create", "payments.verify", "wallets.manage",
    "expenses.create", "purchases.create",
    "catalog.view",
    "stock.view",
    "courier.manage",
    "reports.pnl",
    "billing.view",
    "attendance.own",
  ],
};
