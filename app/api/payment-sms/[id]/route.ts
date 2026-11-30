import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { logAuditTx } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

// Remove an unmatched message (personal money, pasted by mistake). A message
// that verified a payment is that payment's proof and stays.
export async function DELETE(_req: Request, { params }: Params) {
  try {
    const session = await requirePermission("payments.sms_inbox");
    const id = Number((await params).id);
    await prisma.$transaction(async (tx) => {
      const sms = await tx.paymentSms.findUnique({ where: { id } });
      if (!sms) throw new AuthzError(404, "Message not found");
      const gone = await tx.paymentSms.deleteMany({ where: { id, paymentId: null } });
      if (gone.count !== 1) {
        throw new AuthzError(400, "This message verified a payment — it can't be removed");
      }
      await logAuditTx(tx, {
        userId: session.user.id,
        action: "payment_sms.delete",
        entity: "payment_sms",
        entityId: id,
        before: { transactionId: sms.transactionId, amount: Number(sms.amount), rawText: sms.rawText },
      });
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
