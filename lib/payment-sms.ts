import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { logAuditTx } from "./audit";

// Auto-verification: a pasted bKash/Nagad message and a recorded payment that
// carry the same transaction ID AND the same amount verify each other. It runs
// from both sides (a message pasted / a payment recorded), always AFTER the
// write that triggered it has committed, so when the two arrive together the
// later check sees both. Nothing here changes an amount or an order's due: an
// unverified payment already counts, and a rejected one is never revived.

export async function matchPaymentSmsTx(
  tx: Prisma.TransactionClient,
  transactionId: string
): Promise<{ paymentId: number } | null> {
  const sms = await tx.paymentSms.findFirst({
    where: { transactionId: { equals: transactionId, mode: "insensitive" }, paymentId: null },
  });
  if (!sms) return null;
  const payment = await tx.payment.findFirst({
    where: {
      transactionId: { equals: sms.transactionId, mode: "insensitive" },
      type: { not: "REFUND" },
      isRejected: false,
      amount: sms.amount,
      order: { deletedAt: null },
      smsMessage: null,
    },
    select: { id: true, isVerified: true, order: { select: { orderNo: true } } },
  });
  if (!payment) return null;

  // Claim the message first: of two checks racing, only one gets count 1.
  const claimed = await tx.paymentSms.updateMany({
    where: { id: sms.id, paymentId: null },
    data: { paymentId: payment.id, matchedAt: new Date() },
  });
  if (claimed.count !== 1) return null;

  // Already signed off by Accounts → only link the message to it.
  if (!payment.isVerified) {
    // The verifier of record is whoever supplied the proof.
    await tx.payment.update({
      where: { id: payment.id },
      data: { isVerified: true, verifiedBy: sms.createdBy, updatedBy: sms.createdBy },
    });
    await logAuditTx(tx, {
      userId: sms.createdBy,
      action: "payment.auto_verify",
      entity: "payments",
      entityId: payment.id,
      before: { orderNo: payment.order.orderNo, isVerified: false },
      after: {
        orderNo: payment.order.orderNo,
        isVerified: true,
        transactionId: sms.transactionId,
        amount: Number(sms.amount),
        paymentSmsId: sms.id,
      },
    });
  }
  return { paymentId: payment.id };
}

// Post-commit hook for the payment routes. Never fails the payment itself.
export async function autoVerifySafe(transactionId: string | null): Promise<boolean> {
  if (!transactionId) return false;
  try {
    const hit = await prisma.$transaction((tx) => matchPaymentSmsTx(tx, transactionId));
    return hit !== null;
  } catch (e) {
    console.error("payment SMS auto-verify failed", e);
    return false;
  }
}
