import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";

const bodySchema = z.object({
  productIds: z.array(z.number().int().positive()).min(1).max(500),
  vendorId: z.number().int().positive().nullable(), // null = remove from vendor
});

// Put products under a vendor (or take them off). A product has one vendor, so
// assigning moves it from any previous one.
export async function PUT(req: Request) {
  try {
    const session = await requirePermission("purchases.create");
    const { productIds, vendorId } = bodySchema.parse(await req.json());
    if (vendorId !== null) {
      const vendor = await prisma.vendor.findUnique({
        where: { id: vendorId },
        select: { id: true },
      });
      if (!vendor) throw new AuthzError(404, "Vendor not found");
    }
    const before = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, vendorId: true },
    });
    await prisma.product.updateMany({
      where: { id: { in: productIds } },
      data: { vendorId, updatedBy: session.user.id },
    });
    await logAudit({
      userId: session.user.id,
      action: "vendor.assign",
      entity: "vendors",
      entityId: vendorId ?? 0,
      before: { products: before },
      after: { vendorId, productIds },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
