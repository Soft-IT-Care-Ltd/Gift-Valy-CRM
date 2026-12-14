import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideParties,
  extractPhones,
  parsePhone,
  phoneKey,
} from "../lib/customer-phone";

// Made-up numbers in the shapes the old order sheet and the Steadfast export
// actually use (no real customer data).

test("Bangladesh numbers in every typed shape become +880", () => {
  const shapes = [
    "01712345678",
    "1712345678", // sheet dropped the leading 0
    "0 1712-345678",
    "01712-345678",
    "880 1712-345678",
    "+8801712345678",
    "'+8801712345678",
    "8801712345678",
    "+88 01712345678",
    "০১৭১২৩৪৫৬৭৮", // Bangla digits
    " 01712345678",
    "01712345678‎",
    ":01712345678",
    1712345678, // a number cell
  ];
  for (const s of shapes) {
    const p = parsePhone(s);
    assert.ok(p, `parsed ${JSON.stringify(s)}`);
    assert.equal(p.kind, "BD", JSON.stringify(s));
    assert.equal(p.e164, "+8801712345678", JSON.stringify(s));
  }
});

test("foreign numbers with a country code", () => {
  const cases: [unknown, string, string][] = [
    ["966531234567", "+966531234567", "KSA"],
    ["966 53 123 4567", "+966531234567", "KSA"],
    ["+966 053 123 4567", "+966531234567", "KSA"], // trunk 0 after the code
    ["00966531234567", "+966531234567", "KSA"],
    ["971 50 123 4567", "+971501234567", "UAE"],
    ["973 3812 3456", "+97338123456", "Bahrain"],
    ["974 5512 3456", "+97455123456", "Qatar"],
    ["965 6512 3456", "+96565123456", "Kuwait"],
    ["968 9123 4567", "+96891234567", "Oman"],
    ["60 10-123 4567", "+60101234567", "Malaysia"],
    ["601121234567", "+601121234567", "Malaysia"],
    ["+39 351 123 4567", "+393511234567", "Italy"],
    ["+44 7911 123456", "+447911123456", "UK"],
    ["+1 (646) 555-0199", "+16465550199", "USA"],
    [966531234567, "+966531234567", "KSA"],
    ["+962 79 123 4567", "+962791234567", "Other"], // Jordan
  ];
  for (const [raw, e164, country] of cases) {
    const p = parsePhone(raw);
    assert.ok(p, `parsed ${JSON.stringify(raw)}`);
    assert.equal(p.kind, "FOREIGN", JSON.stringify(raw));
    assert.equal(p.e164, e164, JSON.stringify(raw));
    assert.equal(p.country, country, JSON.stringify(raw));
  }
});

test("a Gulf number typed without its country code is kept for a check", () => {
  for (const raw of ["0531234567", "531234567", "55123456"]) {
    const p = parsePhone(raw);
    assert.ok(p, raw);
    assert.equal(p.kind, "FOREIGN");
    assert.equal(p.e164, null);
    assert.equal(p.country, null);
  }
});

test("text, junk and broken number cells give nothing", () => {
  for (const raw of [
    "",
    null,
    undefined,
    "Some Facebook Name",
    "N/A",
    "123",
    9.66531e11 + 0.5, // a cell that lost digits (non-integer)
    "সালমা",
  ]) {
    assert.deepEqual(extractPhones(raw), [], JSON.stringify(raw));
  }
});

test("two numbers in one cell", () => {
  const a = extractPhones("1339000333/01322000444");
  assert.deepEqual(
    a.map((p) => p.e164),
    ["+8801339000333", "+8801322000444"]
  );
  const b = extractPhones("01712345678 01812345678");
  assert.deepEqual(
    b.map((p) => p.e164),
    ["+8801712345678", "+8801812345678"]
  );
  const c = extractPhones("966 53 123 4567, 01712345678");
  assert.deepEqual(
    c.map((p) => p.kind),
    ["FOREIGN", "BD"]
  );
  // the same number twice counts once
  assert.equal(extractPhones("01712345678 / 1712345678").length, 1);
});

test("client and recipient are decided by number type, not column", () => {
  // normal: foreign client, BD recipient
  let r = decideParties("966 53 123 4567", "1712345678");
  assert.equal(r.client?.e164, "+966531234567");
  assert.equal(r.recipient?.e164, "+8801712345678");
  assert.equal(r.local, false);

  // swapped columns
  r = decideParties("0 1812-345678", "971 50 123 4567");
  assert.equal(r.client?.e164, "+971501234567");
  assert.equal(r.recipient?.e164, "+8801812345678");
  assert.equal(r.local, false);

  // local buyer: both BD, buyer = customer column
  r = decideParties("880 1912-345678", "01712345678");
  assert.equal(r.client?.e164, "+8801912345678");
  assert.equal(r.recipient?.e164, "+8801712345678");
  assert.equal(r.local, true);

  // local buyer with a name in the customer column: buyer = recipient
  r = decideParties("Some Facebook Name", "1812345678");
  assert.equal(r.client?.e164, "+8801812345678");
  assert.equal(r.local, true);

  // only a foreign number (a reminder row with no recipient yet)
  r = decideParties("", "966531234567");
  assert.equal(r.client?.e164, "+966531234567");
  assert.equal(r.recipient, null);

  // second recipient number is kept as extra
  r = decideParties("966531234567", "1339000333/01322000444");
  assert.equal(r.recipient?.e164, "+8801339000333");
  assert.deepEqual(
    r.extra.map((p) => p.e164),
    ["+8801322000444"]
  );

  // nothing usable
  r = decideParties("", "");
  assert.equal(r.client, null);
  assert.equal(r.recipient, null);
});

test("phoneKey matches an order-form number to the imported one", () => {
  assert.equal(phoneKey("966531234567"), phoneKey("+966 53 123 4567"));
  assert.equal(phoneKey("+966531234567"), "+966531234567");
  assert.equal(phoneKey("abc"), null);
});
