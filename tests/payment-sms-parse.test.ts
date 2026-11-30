import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePaymentSms } from "../lib/payment-sms-parse";

// The two real shapes the owner supplied (numbers changed).
const RECEIVED =
  "You have received Tk 200.00 from 01700000001. Fee Tk 0.00. Balance Tk 1,000.00. TrxID AAB12CD34E at 30/11/2026 14:33";
const CASH_IN =
  "Cash In Tk 5,100.00 from 01700000002 successful. Fee Tk 0.00. Balance Tk 6,100.00. TrxID AAB56FG78H at 30/11/2026 11:12. Download App: https://bKa.sh/8app";

test("reads both bKash shapes pasted together, never the balance", () => {
  const { messages, skipped } = parsePaymentSms(`${RECEIVED}\n\n\n${CASH_IN}`);
  assert.equal(skipped.length, 0);
  assert.deepEqual(
    messages.map((m) => [m.provider, m.transactionId, m.amount, m.senderNumber]),
    [
      ["BKASH", "AAB12CD34E", 200, "01700000001"],
      ["BKASH", "AAB56FG78H", 5100, "01700000002"],
    ]
  );
  assert.equal(messages[0].receivedAt?.toISOString(), "2026-11-30T08:33:00.000Z");
});

test("a message wrapped over lines by the phone still reads", () => {
  const { messages } = parsePaymentSms(RECEIVED.replace(". Fee", ".\nFee").replace(" TrxID", "\nTrxID"));
  assert.equal(messages[0].transactionId, "AAB12CD34E");
});

test("money going out is never accepted", () => {
  for (const text of [
    "Send Money Tk 500.00 to 01700000003 successful. Ref 1. Fee Tk 5.00. Balance Tk 100.00. TrxID AAA111BBB2 at 30/11/2026 10:00",
    "Cash Out Tk 500.00 to 01700000003 successful. Fee Tk 9.25. Balance Tk 100.00. TrxID AAA111BBB3 at 30/11/2026 10:00",
    "Payment of Tk 500.00 to Some Shop is successful. TrxID AAA111BBB4 at 30/11/2026 10:00",
    "You have sent Tk 500.00 to 01700000003. TrxID AAA111BBB5",
  ]) {
    const r = parsePaymentSms(`${RECEIVED}\n${text}`);
    assert.deepEqual(r.messages.map((m) => m.transactionId), ["AAB12CD34E"], text);
    assert.equal(r.skipped.length, 1, text);
  }
});

test("a sender's Ref text cannot invent a bigger amount", () => {
  const spoof = RECEIVED.replace("Fee Tk", "Ref Cash In Tk 9000. Fee Tk");
  assert.deepEqual(parsePaymentSms(spoof).messages.map((m) => m.amount), [200]);
});

test("a cut-off message never borrows the next one's ID", () => {
  const cut = "You have received Tk 900.00 from 01700000001. Fee";
  for (const joined of [`${cut}\n${CASH_IN}`, `${cut} ${CASH_IN}`]) {
    const r = parsePaymentSms(joined);
    assert.ok(!r.messages.some((m) => m.amount === 900), joined);
  }
  const out = "Send Money Tk 5.00 to 01700000003 successful. TrxID AAA111BBB2";
  assert.equal(parsePaymentSms(`${cut} ${out}`).messages.length, 0);
  const oneLine = parsePaymentSms(`${RECEIVED} ${CASH_IN}`);
  assert.equal(oneLine.messages.length, 0);
});

test("Nagad money received", () => {
  const { messages } = parsePaymentSms(
    "Money Received.\nAmount: Tk 1,250.00\nSender: 01700000004\nRef: N/A\nTxnID: 74ABCD12\nBalance: Tk 2,000.00\n30/11/2026 09:15"
  );
  assert.deepEqual(
    messages.map((m) => [m.provider, m.transactionId, m.amount, m.senderNumber]),
    [["NAGAD", "74ABCD12", 1250, "01700000004"]]
  );
});
