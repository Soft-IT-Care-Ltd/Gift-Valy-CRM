import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { vendorSchema } from "@/lib/vendor-schema";

type Params = { params: Promise<{ id: string }> };

async function findVendor(raw: string) {
  const id = Number(raw);
  const vendor = Number.isInteger(id)
    ? await prisma.vendor.findUnique({ where: { id } })
    : null;
  if (!vendor) throw new AuthzError(404, "Vendor not found");
  return vendor;
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const session = await requirePermission("purchases.create");
    const before = await findVendor((await params).id);
    const data = vendorSchema.parse(await req.json());
    const clash = await prisma.vendor.findFirst({
      where: { id: { not: before.id }, name: { equals: data.name, mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) throw new AuthzError(400, "A vendor with this name already exists");
    await prisma.vendor.update({
      where: { id: before.id },
      data: { ...data, updatedBy: session.user.id },
    });
    await logAudit({
      userId: session.user.id,
      action: "vendor.update",
      entity: "vendors",
      entityId: before.id,
      before: { name: before.name, phone: before.phone, address: before.address, notes: before.notes },
      after: data,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}

// Its products become "no vendor" (FK SetNull). Past purchases keep the
// supplier name they were saved with.
export async function DELETE(_req: Request, { params }: Params) {
  try {
    const session = await requirePermission("purchases.create");
    const vendor = await findVendor((await params).id);
    await prisma.vendor.delete({ where: { id: vendor.id } });
    await logAudit({
      userId: session.user.id,
      action: "vendor.delete",
      entity: "vendors",
      entityId: vendor.id,
      before: { name: vendor.name, phone: vendor.phone },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
