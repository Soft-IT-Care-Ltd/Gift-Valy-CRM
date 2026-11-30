import { requirePagePermission } from "@/lib/page-auth";
import { getEffectivePermissions } from "@/lib/rbac";
import { canSeeCosts } from "@/lib/catalog";
import { buildPurchasePlannerData } from "@/lib/purchase-planner";
import { PurchasePlannerClient } from "@/components/purchases/purchase-planner-client";

export const dynamic = "force-dynamic";

// "I want to buy for N of this package — what do I need, what is short, and
// what will it cost?" Gated like the Requirement Planner.
export default async function PurchasePlannerPage() {
  const session = await requirePagePermission("purchases.create");
  const permissions = await getEffectivePermissions(session.user.id);
  const showCosts = canSeeCosts(permissions);
  const data = await buildPurchasePlannerData();
  if (!showCosts) data.products = data.products.map((p) => ({ ...p, avgCost: 0 }));

  return <PurchasePlannerClient {...data} showCosts={showCosts} />;
}
