import { prisma } from "@/lib/db";
import { requirePagePermission } from "@/lib/page-auth";
import {
  VerificationQueueClient,
  type VerifyPaymentRow,
} from "@/components/money/verification-queue-client";

export const dynamic = "force-dynamic";

// Recently-verified window: keep the last 30 days visible so a mistaken sign-off
// can be flagged back. Helper keeps Date.now() out of the component render body.
function verifiedCutoff(): Date {
  return new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
}

// SPEC §8 — Accounts verification queue: payments awaiting sign-off against the
// wallet statement; unverified ones stay flagged. payments.verify roles.
export default async function VerificationPage() {
  await requirePagePermission("payments.verify");

  // The queue = every pending payment (any age), plus payments verified or
  // rejected in the last 30 days so a mistaken resolution can be reopened.
  const cutoff = verifiedCutoff();
  const payments = await prisma.payment.findMany({
    where: {
      OR: [
        { isVerified: false, isRejected: false }, // pending
        { isVerified: true, updatedAt: { gte: cutoff } }, // recently verified
        { isRejected: true, updatedAt: { gte: cutoff } }, // recently rejected
      ],
    },
    orderBy: [{ isVerified: "asc" }, { paymentDate: "asc" }],
    include: {
      wallet: { select: { name: true } },
      smsMessage: { select: { id: true } },
      order: {
        select: {
          id: true,
          orderNo: true,
          customer: { select: { name: true } },
        },
      },
    },
  });

  // A waiting bKash/Nagad message with the same ID but another amount is the
  // thing Accounts most needs to see before signing off by hand.
  const waitingSms = await prisma.paymentSms.findMany({
    where: {
      paymentId: null,
      transactionId: {
        in: payments.flatMap((p) => (p.transactionId ? [p.transactionId.toUpperCase()] : [])),
      },
    },
    select: { transactionId: true, amount: true },
  });
  const smsAmount = new Map(waitingSms.map((m) => [m.transactionId, Number(m.amount)]));

  const rows: VerifyPaymentRow[] = payments.map((p) => ({
    id: p.id,
    paymentDate: p.paymentDate.toISOString(),
    orderId: p.order.id,
    orderNo: p.order.orderNo,
    customerName: p.order.customer.name,
    type: p.type,
    method: p.method,
    walletName: p.wallet?.name ?? null,
    amount: Number(p.amount),
    transactionId: p.transactionId,
    senderNumber: p.senderNumber,
    screenshotUrl: p.screenshotUrl,
    isVerified: p.isVerified,
    isRejected: p.isRejected,
    rejectionReason: p.rejectionReason,
    verifiedBySms: p.smsMessage !== null,
    smsAmount: p.smsMessage
      ? null
      : (smsAmount.get(p.transactionId?.toUpperCase() ?? "") ?? null),
  }));

  return <VerificationQueueClient rows={rows} />;
}
