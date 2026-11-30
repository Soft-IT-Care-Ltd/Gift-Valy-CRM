import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { vendorSchema } from "@/lib/vendor-schema";

export async function POST(req: Request) {
  try {
    const session = await requirePermission("purchases.create");
    const data = vendorSchema.parse(await req.json());
    const clash = await prisma.vendor.findFirst({
      where: { name: { equals: data.name, mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) throw new AuthzError(400, "A vendor with this name already exists");
    const vendor = await prisma.vendor.create({
      data: { ...data, createdBy: session.user.id, updatedBy: session.user.id },
    });
    await logAudit({
      userId: session.user.id,
      action: "vendor.create",
      entity: "vendors",
      entityId: vendor.id,
      after: data,
    });
    return NextResponse.json({ id: vendor.id }, { status: 201 });
  } catch (e) {
    return apiError(e);
  }
}
