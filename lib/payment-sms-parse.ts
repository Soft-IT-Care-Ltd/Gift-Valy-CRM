// Reads bKash / Nagad "money received" messages pasted from a phone. Pure and
// client-safe. WHITELIST only: a message that is not clearly money COMING IN
// (send money, cash out, payment, recharge…) is never accepted, because an
// accepted message can verify a payment on its own.

export type ParsedSms = {
  provider: "BKASH" | "NAGAD";
  transactionId: string;
  amount: number;
  senderNumber: string | null;
  receivedAt: Date | null; // the time printed in the message (Dhaka)
  rawText: string;
};

export type SmsParseResult = {
  messages: ParsedSms[];
  skipped: { text: string; reason: string }[];
};

// How a transaction ID is stored and compared, for payments and messages alike.
export function normalizeTrxId(v: string): string {
  return v.replace(/\s+/g, "").toUpperCase();
}

// A new message begins only at the start of a line — text the SENDER typed
// (the Ref field) sits mid-line and so can never open a message of its own.
const MESSAGE_START =
  /^(?=[ \t]*(?:You have |Cash ?In (?:Tk|Received)|Money Received|Cash ?Out|Send Money|Money Sent|Payment |Mobile Recharge|Recharge |Bill ))/gim;

const NUM = String.raw`([0-9][0-9,]*(?:\.[0-9]{1,2})?)`;
const TRX = /\b(?:TrxID|TxnID|Txn ID|Trx ID)\s*:?\s*([A-Z0-9]{6,20})\b/gi;

const BKASH_RECEIVED = new RegExp(
  String.raw`^You have received (?:payment )?Tk\.? ?${NUM} from (\+?[0-9]{11,14})\b`,
  "i"
);
const BKASH_CASH_IN = new RegExp(
  String.raw`^Cash In Tk\.? ?${NUM} from (\+?[0-9]{11,14}) successful\b`,
  "i"
);
const NAGAD_START = /^(?:Money Received|Cash ?In Received)\b/i;
const NAGAD_AMOUNT = new RegExp(String.raw`\bAmount\s*:\s*Tk\.? ?${NUM}`, "i");
const NAGAD_SENDER = /\b(?:Sender|Uddokta|From)\s*:\s*(\+?[0-9]{11,14})\b/i;

function toAmount(s: string): number {
  return Number(s.replace(/,/g, ""));
}

// "30/11/2026 14:33" — day/month/year, Dhaka time.
function readTime(text: string): Date | null {
  const m = text.match(/\b(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})\b/);
  if (!m) return null;
  const d = new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00+06:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parsePaymentSms(input: string): SmsParseResult {
  const result: SmsParseResult = { messages: [], skipped: [] };
  const chunks = input
    .replace(/\r\n?/g, "\n")
    .replace(/ /g, " ")
    .split(MESSAGE_START)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const raw of chunks) {
    const text = raw.replace(/\s+/g, " ");
    const skip = (reason: string) => result.skipped.push({ text: raw, reason });

    const bkash = text.match(BKASH_RECEIVED) ?? text.match(BKASH_CASH_IN);
    const nagad = !bkash && NAGAD_START.test(text);
    if (!bkash && !nagad) {
      skip("Not a money-received message");
      continue;
    }
    // A cut-off message run into the next one on the same line would borrow its
    // ID. A whole message names one other number (bKash) / one Amount (Nagad).
    const joined = bkash
      ? (text.match(/\b(?:from|to) \+?[0-9]{11,14}\b/gi)?.length ?? 0) > 1
      : (text.match(/\bAmount\s*:/gi)?.length ?? 0) > 1;
    if (joined) {
      skip("Two messages are joined together — put each on a new line");
      continue;
    }
    // Two IDs in one block means two messages ran together — never guess which
    // ID belongs to which amount.
    const ids = [...text.matchAll(TRX)];
    if (ids.length !== 1) {
      skip(
        ids.length === 0
          ? "Transaction ID not found — copy the whole message"
          : "Two messages are joined together — put each on a new line"
      );
      continue;
    }
    const amountText = bkash ? bkash[1] : text.match(NAGAD_AMOUNT)?.[1];
    const amount = amountText ? toAmount(amountText) : 0;
    if (!(amount > 0)) {
      skip("Amount not found");
      continue;
    }
    result.messages.push({
      provider: bkash ? "BKASH" : "NAGAD",
      transactionId: normalizeTrxId(ids[0][1]),
      amount,
      senderNumber: bkash ? bkash[2] : (text.match(NAGAD_SENDER)?.[1] ?? null),
      receivedAt: readTime(text),
      rawText: raw,
    });
  }
  return result;
}
