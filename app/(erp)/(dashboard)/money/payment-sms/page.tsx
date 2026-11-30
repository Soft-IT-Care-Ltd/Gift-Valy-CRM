import { prisma } from "@/lib/db";
import { requirePagePermission } from "@/lib/page-auth";
import {
  PaymentSmsClient,
  type PaymentSmsRow,
} from "@/components/money/payment-sms-client";

export const dynamic = "force-dynamic";

const VERIFIED_SHOWN = 200;

export default async function PaymentSmsPage() {
  await requirePagePermission("payments.sms_inbox");

  const include = {
    payment: { select: { order: { select: { orderNo: true, deletedAt: true } } } },
  } as const;
  const [unmatched, matched] = await Promise.all([
    prisma.paymentSms.findMany({ where: { paymentId: null }, orderBy: { id: "desc" }, include }),
    prisma.paymentSms.findMany({
      where: { paymentId: { not: null } },
      orderBy: { matchedAt: "desc" },
      take: VERIFIED_SHOWN,
      include,
    }),
  ]);

  // Why an unmatched message is unmatched: a payment already carries its
  // transaction ID but couldn't be verified from it.
  const sameId = unmatched.length
    ? await prisma.payment.findMany({
        where: {
          transactionId: { in: unmatched.map((m) => m.transactionId), mode: "insensitive" },
          order: { deletedAt: null },
        },
        select: {
          transactionId: true,
          type: true,
          amount: true,
          isRejected: true,
          order: { select: { orderNo: true } },
        },
      })
    : [];
  const byId = new Map(sameId.map((p) => [p.transactionId!.toUpperCase(), p]));

  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set([...unmatched, ...matched].map((m) => m.createdBy))] } },
    select: { id: true, name: true },
  });
  const userName = new Map(users.map((u) => [u.id, u.name]));

  const rows: PaymentSmsRow[] = [...unmatched, ...matched].map((m) => {
    const other = m.paymentId === null ? byId.get(m.transactionId) : undefined;
    let problem: string | null = null;
    if (other) {
      if (other.type === "REFUND") problem = "This ID is recorded as a refund";
      else if (other.isRejected) problem = "The payment was rejected";
      else if (Number(other.amount) !== Number(m.amount))
        problem = `Amount differs — the order entry says ৳${Number(other.amount).toLocaleString("en-US")}`;
      else problem = "Not verified yet — paste the message again to re-check";
    }
    return {
      id: m.id,
      status: m.paymentId !== null ? "verified" : other ? "problem" : "waiting",
      provider: m.provider,
      transactionId: m.transactionId,
      amount: Number(m.amount),
      senderNumber: m.senderNumber,
      time: (m.receivedAt ?? m.createdAt).toISOString(),
      orderNo: m.payment?.order.orderNo ?? other?.order.orderNo ?? null,
      problem,
      pastedBy: userName.get(m.createdBy) ?? "—",
      rawText: m.rawText,
    };
  });

  return <PaymentSmsClient rows={rows} />;
}
