import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { parsePaymentSms } from "@/lib/payment-sms-parse";
import { matchPaymentSmsTx } from "@/lib/payment-sms";

const bodySchema = z.object({
  text: z.string().trim().min(1, "Paste a message first").max(60_000, "Too much text — paste fewer messages at a time"),
});

// Paste one or many bKash/Nagad messages. Each is saved once (by transaction
// ID) and checked against the recorded payments straight away; pasting a saved
// message again simply re-checks it.
export async function POST(req: Request) {
  try {
    const session = await requirePermission("payments.sms_inbox");
    const { text } = bodySchema.parse(await req.json());
    const { messages, skipped } = parsePaymentSms(text);
    if (messages.length === 0) {
      throw new AuthzError(400, skipped[0]?.reason ?? "No money-received message found");
    }

    const { count: added } = await prisma.paymentSms.createMany({
      data: messages.map((m) => ({ ...m, createdBy: session.user.id })),
      skipDuplicates: true,
    });

    let verified = 0;
    const ids = [...new Set(messages.map((m) => m.transactionId))];
    for (const trx of ids) {
      if (await prisma.$transaction((tx) => matchPaymentSmsTx(tx, trx))) verified++;
    }

    await logAudit({
      userId: session.user.id,
      action: "payment_sms.paste",
      entity: "payment_sms",
      after: { added, verified, transactionIds: ids },
    });
    return NextResponse.json({
      added,
      duplicates: messages.length - added,
      verified,
      skipped,
    });
  } catch (e) {
    return apiError(e);
  }
}
