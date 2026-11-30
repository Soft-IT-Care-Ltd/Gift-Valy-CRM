// Auto-verification rules (lib/payment-sms.ts), run inside ONE rolled-back
// transaction on a real order — nothing is written.
import { PrismaClient } from "@prisma/client";
import { matchPaymentSmsTx } from "../lib/payment-sms";

const prisma = new PrismaClient();
const ROLLBACK = "ROLLBACK_SENTINEL";
let failed = 0;
function check(label: string, cond: boolean) {
  if (!cond) failed++;
  console.log(`  ${cond ? "✓" : "✗"} ${label}`);
}

async function main() {
  try {
    await prisma.$transaction(
      async (tx) => {
        const order = await tx.order.findFirstOrThrow({ where: { deletedAt: null } });
        const admin = await tx.user.findFirstOrThrow({ where: { role: { name: "Admin" } } });
        const sms = (transactionId: string, amount: number) =>
          tx.paymentSms.create({
            data: { provider: "BKASH", transactionId, amount, rawText: "test", createdBy: admin.id },
          });
        const pay = (transactionId: string, amount: number, extra: object = {}) =>
          tx.payment.create({
            data: { orderId: order.id, type: "PARTIAL", method: "BKASH", amount, transactionId, ...extra },
          });
        const verified = async (id: number) =>
          (await tx.payment.findUniqueOrThrow({ where: { id } })).isVerified;

        const early = await sms("VSMSTEST01", 200);
        check("message with no entry waits", (await matchPaymentSmsTx(tx, "VSMSTEST01")) === null);
        const p1 = await pay("vsmstest01", 200); // typed in lower case
        check("entry matches the waiting message", (await matchPaymentSmsTx(tx, "vsmstest01"))?.paymentId === p1.id);
        check("payment is verified", await verified(p1.id));
        check("checking again does nothing", (await matchPaymentSmsTx(tx, "VSMSTEST01")) === null);

        const p2 = await pay("VSMSTEST02", 500);
        await sms("VSMSTEST02", 50);
        check("amount mismatch does not verify", (await matchPaymentSmsTx(tx, "VSMSTEST02")) === null && !(await verified(p2.id)));

        const p3 = await pay("VSMSTEST03", 300, { isRejected: true });
        await sms("VSMSTEST03", 300);
        check("rejected payment is not revived", (await matchPaymentSmsTx(tx, "VSMSTEST03")) === null && !(await verified(p3.id)));

        const p4 = await pay("VSMSTEST04", 400, { type: "REFUND" });
        await sms("VSMSTEST04", 400);
        check("refund is never matched", (await matchPaymentSmsTx(tx, "VSMSTEST04")) === null && !(await verified(p4.id)));

        await tx.payment.delete({ where: { id: p1.id } });
        check(
          "deleted payment frees its message",
          (await tx.paymentSms.findUniqueOrThrow({ where: { id: early.id } })).paymentId === null
        );
        throw new Error(ROLLBACK);
      },
      { timeout: 60_000 }
    );
  } catch (e) {
    if ((e as Error).message !== ROLLBACK) throw e;
  }
  console.log(failed ? `\n${failed} FAILED` : "\nAll passed (rolled back).");
  process.exitCode = failed ? 1 : 0;
}
main().finally(() => prisma.$disconnect());
