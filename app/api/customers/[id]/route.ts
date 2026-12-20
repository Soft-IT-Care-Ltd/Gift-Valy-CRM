import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { parsePhone } from "@/lib/customer-phone";
import { CUSTOMER_COUNTRIES } from "@/lib/order-constants";

const body = z.object({
  name: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  country: z.string().trim().max(40).optional(),
});

// Customers — fix an imported customer's name, number or country (e.g. a
// number the sheet had without its country code). The number is re-read so it
// is stored the same way as everywhere else (+<code><number>).
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requirePermission("customers.import");
    const id = Number((await params).id);
    if (!id) throw new AuthzError(400, "Invalid customer id");
    const data = body.parse(await req.json());

    const before = await prisma.customer.findUnique({
      where: { id },
      select: { name: true, phoneForeign: true, country: true, phoneNeedsCheck: true },
    });
    if (!before) throw new AuthzError(404, "Customer not found");

    const update: Prisma.CustomerUpdateInput = { updatedBy: session.user.id };
    if (data.name !== undefined) update.name = data.name;
    if (data.country !== undefined) {
      if (!(CUSTOMER_COUNTRIES as readonly string[]).includes(data.country)) {
        throw new AuthzError(400, "Unknown country");
      }
      update.country = data.country;
    }
    if (data.phone !== undefined && data.phone !== before.phoneForeign) {
      const p = parsePhone(data.phone);
      if (!p?.e164) {
        throw new AuthzError(400, "Enter the number with its country code, e.g. +966 5X XXX XXXX");
      }
      update.phoneForeign = p.e164;
      update.phoneNeedsCheck = false;
      update.isLocal = p.kind === "BD";
      if (data.country === undefined && p.country) update.country = p.country;
    }

    try {
      await prisma.customer.update({ where: { id }, data: update });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new AuthzError(409, "Another customer already has this number");
      }
      throw e;
    }
    await logAudit({
      userId: session.user.id,
      action: "customer.update",
      entity: "customers",
      entityId: id,
      before,
      after: data,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
