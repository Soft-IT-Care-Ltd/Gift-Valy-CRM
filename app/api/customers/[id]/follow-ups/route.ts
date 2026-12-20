import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { logAuditTx } from "@/lib/audit";
import { FOLLOW_UP_OUTCOMES } from "@/lib/customer-list-constants";

const body = z.object({
  outcome: z.enum(FOLLOW_UP_OUTCOMES),
  note: z.string().trim().max(1000).optional().default(""),
  nextFollowUpAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

// Customers — log one follow-up call: what happened, a note, and when to call
// next. Sets the customer's last-contacted time and next follow-up date.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requirePermission("customers.view");
    const customerId = Number((await params).id);
    if (!customerId) throw new AuthzError(400, "Invalid customer id");
    const data = body.parse(await req.json());
    const next = data.nextFollowUpAt ? new Date(`${data.nextFollowUpAt}T00:00:00Z`) : null;

    const exists = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!exists) throw new AuthzError(404, "Customer not found");

    const followUp = await prisma.$transaction(async (tx) => {
      const f = await tx.customerFollowUp.create({
        data: {
          customerId,
          outcome: data.outcome,
          note: data.note || null,
          nextFollowUpAt: next,
          createdBy: session.user.id,
        },
      });
      await tx.customer.update({
        where: { id: customerId },
        data: { lastContactedAt: f.createdAt, nextFollowUpAt: next },
      });
      await logAuditTx(tx, {
        userId: session.user.id,
        action: "customer.follow_up",
        entity: "customers",
        entityId: customerId,
        after: { outcome: data.outcome, nextFollowUpAt: data.nextFollowUpAt ?? null },
      });
      return f;
    });
    return NextResponse.json({ id: followUp.id }, { status: 201 });
  } catch (e) {
    return apiError(e);
  }
}
