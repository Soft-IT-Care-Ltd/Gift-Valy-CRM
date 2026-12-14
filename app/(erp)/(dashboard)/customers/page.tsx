import { requirePagePermission } from "@/lib/page-auth";
import { getEffectivePermissions } from "@/lib/rbac";
import { listCustomers } from "@/lib/customer-list";
import { parseCustomerFilters } from "@/lib/customer-list-constants";
import { CustomersClient } from "@/components/customers/customers-client";

export const dynamic = "force-dynamic";

// Customers (Dec 2026) — everyone who ever ordered, CRM orders plus the old
// Google order sheet, ranked by spend or order count, for follow-up calls.
export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePagePermission("customers.view");
  const permissions = await getEffectivePermissions(session.user.id);
  const filters = parseCustomerFilters(await searchParams);
  const result = await listCustomers(filters);
  return (
    <CustomersClient
      filters={filters}
      result={result}
      canImport={permissions.includes("customers.import")}
    />
  );
}
