import { requirePermission, apiError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { listAllCustomers } from "@/lib/customer-list";
import { parseCustomerFilters } from "@/lib/customer-list-constants";
import { toCsv } from "@/lib/csv";

// Customers — the filtered list as CSV (for a calling sheet). A bulk export
// of customer numbers, so it is audit-logged.
export async function GET(req: Request) {
  try {
    const session = await requirePermission("customers.view");
    const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
    const filters = parseCustomerFilters(sp);
    const rows = await listAllCustomers(filters);
    await logAudit({
      userId: session.user.id,
      action: "customers.export",
      entity: "customers",
      after: { filters: { ...filters, page: undefined }, rows: rows.length },
    });
    const csv = toCsv(
      [
        "Name", "Phone", "Country", "Type", "Orders", "Delivered", "Cancelled/returned",
        "Spent (BDT)", "Recipients", "First order", "Last order", "Next follow-up",
        "Number needs check",
      ],
      rows.map((r) => [
        r.name, r.phone, r.country, r.isLocal ? "Local" : "Probashi", r.orders, r.delivered,
        r.cancelled, r.spent, r.recipients, r.firstOrderAt, r.lastOrderAt, r.nextFollowUpAt,
        r.phoneNeedsCheck ? "yes" : "",
      ])
    );
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="customers.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return apiError(e);
  }
}
