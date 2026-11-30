import { prisma } from "@/lib/db";
import { requirePagePermission } from "@/lib/page-auth";
import { VendorsClient } from "@/components/purchases/vendors-client";

export const dynamic = "force-dynamic";

// Vendor list: who each product is bought from.
export default async function VendorsPage() {
  await requirePagePermission("purchases.create");

  const [vendors, products] = await Promise.all([
    prisma.vendor.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true, address: true, notes: true },
    }),
    prisma.product.findMany({
      where: { OR: [{ isActive: true }, { vendorId: { not: null } }] },
      orderBy: { name: "asc" },
      select: { id: true, sku: true, name: true, vendorId: true },
    }),
  ]);

  return <VendorsClient vendors={vendors} products={products} />;
}
