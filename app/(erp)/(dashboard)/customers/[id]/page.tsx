import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/page-auth";
import { getEffectivePermissions } from "@/lib/rbac";
import { getCustomerDetail } from "@/lib/customer-list";
import { CustomerDetailClient } from "@/components/customers/customer-detail-client";

export const dynamic = "force-dynamic";

export default async function CustomerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requirePagePermission("customers.view");
  const permissions = await getEffectivePermissions(session.user.id);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const customer = await getCustomerDetail(id);
  if (!customer) notFound();
  return (
    <CustomerDetailClient
      customer={customer}
      canEdit={permissions.includes("customers.import")}
    />
  );
}
