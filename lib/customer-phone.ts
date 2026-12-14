// Customer list — phone parsing for the old order sheet and courier exports.
//
// Gift Valy's rule (SPEC §1.2): the person who orders is abroad and pays from a
// FOREIGN number; the person who receives is in Bangladesh (+880). In the old
// Google Sheet the two numbers are typed by hand into two columns, and the
// columns are not reliable: a foreign number sometimes sits in the recipient
// column, cells lose their leading 0 ("1850000111"), carry spaces/dashes/
// invisible marks ("0 1833-000222", "‎"), Bangla digits, a leading "'",
// two numbers ("1339000333/01322000444"), or a Facebook name instead of a
// number. So the column a number came from is only a hint — the number itself
// decides who is the client (foreign) and who is the recipient (BD).
//
// Pure module (no Prisma, no Node APIs) so both the importer and the tests use it.

export type PhoneKind = "BD" | "FOREIGN";

export interface ParsedPhone {
  // "+8801712345678" / "+966530001111". For a foreign number typed in its
  // local form without a country code ("0530001111") the country can't be
  // known: e164 is then null and `local` holds the digits as typed.
  e164: string | null;
  local: string | null;
  kind: PhoneKind;
  // A CUSTOMER_COUNTRIES label ("KSA", "UAE", … "Other"), or null when the
  // country code is unknown (local-form foreign number).
  country: string | null;
}

// Dialing code → CUSTOMER_COUNTRIES label, with the national (after-code)
// mobile number lengths that are plausible. Countries outside the CRM's list
// map to "Other" (the order form only offers that list).
interface DialCode {
  code: string;
  country: string;
  len: [min: number, max: number];
}

const DIAL_CODES: DialCode[] = [
  { code: "966", country: "KSA", len: [9, 9] },
  { code: "971", country: "UAE", len: [8, 9] },
  { code: "974", country: "Qatar", len: [8, 8] },
  { code: "965", country: "Kuwait", len: [8, 8] },
  { code: "968", country: "Oman", len: [8, 8] },
  { code: "973", country: "Bahrain", len: [8, 8] },
  { code: "960", country: "Maldives", len: [7, 7] },
  { code: "60", country: "Malaysia", len: [9, 10] },
  { code: "65", country: "Singapore", len: [8, 8] },
  { code: "39", country: "Italy", len: [9, 11] },
  { code: "44", country: "UK", len: [10, 10] },
  { code: "61", country: "Australia", len: [9, 9] },
  { code: "49", country: "Germany", len: [10, 11] },
  { code: "33", country: "France", len: [9, 9] },
  { code: "82", country: "South Korea", len: [9, 10] },
  { code: "81", country: "Japan", len: [10, 10] },
  { code: "1", country: "USA", len: [10, 10] }, // +1 = USA/Canada; editable later
  // Other countries Bangladeshis commonly work in — kept as "Other".
  { code: "962", country: "Other", len: [9, 9] }, // Jordan
  { code: "961", country: "Other", len: [7, 8] }, // Lebanon
  { code: "964", country: "Other", len: [10, 10] }, // Iraq
  { code: "967", country: "Other", len: [9, 9] }, // Yemen
  { code: "20", country: "Other", len: [10, 10] }, // Egypt
  { code: "218", country: "Other", len: [9, 9] }, // Libya
  { code: "216", country: "Other", len: [8, 8] }, // Tunisia
  { code: "212", country: "Other", len: [9, 9] }, // Morocco
  { code: "90", country: "Other", len: [10, 10] }, // Turkey
  { code: "7", country: "Other", len: [10, 10] }, // Russia
  { code: "34", country: "Other", len: [9, 9] }, // Spain
  { code: "351", country: "Other", len: [9, 9] }, // Portugal
  { code: "30", country: "Other", len: [10, 10] }, // Greece
  { code: "40", country: "Other", len: [9, 9] }, // Romania
  { code: "48", country: "Other", len: [9, 9] }, // Poland
  { code: "36", country: "Other", len: [9, 9] }, // Hungary
  { code: "420", country: "Other", len: [9, 9] }, // Czechia
  { code: "385", country: "Other", len: [8, 9] }, // Croatia
  { code: "386", country: "Other", len: [8, 8] }, // Slovenia
  { code: "31", country: "Other", len: [9, 9] }, // Netherlands
  { code: "32", country: "Other", len: [9, 9] }, // Belgium
  { code: "41", country: "Other", len: [9, 9] }, // Switzerland
  { code: "43", country: "Other", len: [10, 13] }, // Austria
  { code: "45", country: "Other", len: [8, 8] }, // Denmark
  { code: "46", country: "Other", len: [9, 9] }, // Sweden
  { code: "47", country: "Other", len: [8, 8] }, // Norway
  { code: "358", country: "Other", len: [9, 10] }, // Finland
  { code: "353", country: "Other", len: [9, 9] }, // Ireland
  { code: "64", country: "Other", len: [8, 10] }, // New Zealand
  { code: "91", country: "Other", len: [10, 10] }, // India
  { code: "92", country: "Other", len: [10, 10] }, // Pakistan
  { code: "94", country: "Other", len: [9, 9] }, // Sri Lanka
  { code: "95", country: "Other", len: [8, 10] }, // Myanmar
  { code: "977", country: "Other", len: [10, 10] }, // Nepal
  { code: "975", country: "Other", len: [8, 8] }, // Bhutan
  { code: "86", country: "Other", len: [11, 11] }, // China
  { code: "852", country: "Other", len: [8, 8] }, // Hong Kong
  { code: "853", country: "Other", len: [8, 8] }, // Macau
  { code: "886", country: "Other", len: [9, 9] }, // Taiwan
  { code: "66", country: "Other", len: [9, 9] }, // Thailand
  { code: "84", country: "Other", len: [9, 10] }, // Vietnam
  { code: "62", country: "Other", len: [9, 12] }, // Indonesia
  { code: "63", country: "Other", len: [10, 10] }, // Philippines
  { code: "673", country: "Other", len: [7, 7] }, // Brunei
  { code: "27", country: "Other", len: [9, 9] }, // South Africa
  { code: "230", country: "Other", len: [8, 8] }, // Mauritius
  { code: "248", country: "Other", len: [7, 7] }, // Seychelles
  { code: "254", country: "Other", len: [9, 9] }, // Kenya
  { code: "255", country: "Other", len: [9, 9] }, // Tanzania
  { code: "256", country: "Other", len: [9, 9] }, // Uganda
  { code: "234", country: "Other", len: [10, 10] }, // Nigeria
  { code: "55", country: "Other", len: [10, 11] }, // Brazil
  { code: "52", country: "Other", len: [10, 10] }, // Mexico
];

// Longest code first so "966" wins over a hypothetical "96".
const DIAL_CODES_BY_LENGTH = [...DIAL_CODES].sort(
  (a, b) => b.code.length - a.code.length
);

const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";

// Bangla → ASCII digits; drop invisible marks (LRM/RLM, zero-width, NBSP).
function cleanText(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const b = BANGLA_DIGITS.indexOf(ch);
    out += b >= 0 ? String(b) : ch;
  }
  return out.replace(/[​-‏‪-‮⁠﻿]/g, "").replace(/ /g, " ");
}

// A spreadsheet number cell can arrive as 966530001111 (number) or, worse,
// in scientific notation (9.66531E+11) — the latter has lost digits and can't
// be trusted, so it is rejected.
function cellToText(raw: unknown): string {
  if (raw == null) return "";
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) return "";
    return String(raw);
  }
  return String(raw);
}

const BD_MOBILE = /^1[3-9]\d{8}$/; // after the leading 0 / 880

function bd(national10: string): ParsedPhone {
  return { e164: `+880${national10}`, local: null, kind: "BD", country: "Bangladesh" };
}

// Parse one digits-only token. `international` = it was written with "+" or
// "00", so the digits start with a country code.
function parseDigits(digits: string, international: boolean): ParsedPhone | null {
  if (digits.length < 7 || digits.length > 15) return null;

  // ---- Bangladesh ----
  // 880 1XXXXXXXXX, 88 01XXXXXXXXX (= 8801…), 0 880 …
  const d880 = digits.replace(/^0+(?=880)/, "");
  if (d880.startsWith("880")) {
    const rest = d880.slice(3).replace(/^0(?=1)/, ""); // "+880 017…" typo
    if (BD_MOBILE.test(rest)) return bd(rest);
  }
  if (!international) {
    if (/^01[3-9]\d{8}$/.test(digits)) return bd(digits.slice(1));
    if (BD_MOBILE.test(digits)) return bd(digits); // the sheet dropped the 0
    if (/^001[3-9]\d{8}$/.test(digits)) return bd(digits.slice(2));
  }

  // ---- Foreign with a country code ----
  const body = digits.replace(/^00/, "");
  for (const dc of DIAL_CODES_BY_LENGTH) {
    if (!body.startsWith(dc.code)) continue;
    // A trunk 0 typed after the code ("+44 07…", "966 05…") is dropped.
    const national = body.slice(dc.code.length).replace(/^0/, "");
    if (national.length >= dc.len[0] && national.length <= dc.len[1]) {
      return {
        e164: `+${dc.code}${national}`,
        local: null,
        kind: "FOREIGN",
        country: dc.country,
      };
    }
  }

  if (international) {
    // An international number with a code we don't list — still foreign.
    if (body.length >= 8 && body.length <= 15 && !body.startsWith("880")) {
      return { e164: `+${body}`, local: null, kind: "FOREIGN", country: "Other" };
    }
    return null;
  }

  // ---- Foreign number in its local form (no country code) ----
  // Gulf mobiles: 05XXXXXXXX (KSA/UAE) or the same without the 0 (5XXXXXXXX);
  // 8-digit Qatar/Kuwait/Oman/Bahrain/Singapore numbers. The country can't be
  // told apart, so the number is kept as typed and flagged for a check.
  if (/^0?5\d{8}$/.test(digits) || /^[2-9]\d{7}$/.test(digits)) {
    return { e164: null, local: digits, kind: "FOREIGN", country: null };
  }
  return null;
}

// Every phone number found in one spreadsheet cell, in order, de-duplicated.
// Text with no number ("Some Facebook Name") gives [].
export function extractPhones(raw: unknown): ParsedPhone[] {
  const text = cleanText(cellToText(raw));
  if (!text.trim()) return [];
  // Split into candidate numbers: runs of digits joined by space/dash/dot/
  // brackets, optionally led by + or 00. "/", ",", ";", "|", newlines and
  // letters separate two numbers.
  const out: ParsedPhone[] = [];
  const seen = new Set<string>();
  const re = /(\+?)\s*([\d][\d\s\-.()]*[\d])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const plus = m[1] === "+";
    const digits = m[2].replace(/\D/g, "");
    const found = parseDigits(digits, plus || digits.startsWith("00"));
    // "01712345678 01812345678" typed with a space looks like one long run:
    // try splitting a run that didn't parse at its space groups.
    if (!found && /\s/.test(m[2])) {
      for (const part of m[2].split(/\s{2,}|\s(?=0?1[3-9]\d)/)) {
        const pd = part.replace(/\D/g, "");
        const p = parseDigits(pd, false);
        if (p) pushUnique(out, seen, p);
      }
      continue;
    }
    if (found) pushUnique(out, seen, found);
  }
  return out;
}

function pushUnique(out: ParsedPhone[], seen: Set<string>, p: ParsedPhone) {
  const key = p.e164 ?? `local:${p.local}`;
  if (seen.has(key)) return;
  seen.add(key);
  out.push(p);
}

// The single best reading of a cell (first number), or null.
export function parsePhone(raw: unknown): ParsedPhone | null {
  return extractPhones(raw)[0] ?? null;
}

// The key an existing customers.phone_foreign value is compared on, so that a
// number saved by the order form as "966530001111" or "+966 53 000 1111"
// matches the imported "+966530001111".
export function phoneKey(raw: unknown): string | null {
  const p = parsePhone(raw);
  if (!p) return null;
  return p.e164 ?? `local:${p.local}`;
}

// One order row's two numbers, decided by number type (not column):
// the client is the first FOREIGN number (customer column first), the
// recipient is the first BD number (recipient column first). With no foreign
// number at all the buyer is local: the customer column's BD number if there
// is one, else the recipient's own number.
export interface RowParties {
  client: ParsedPhone | null;
  recipient: ParsedPhone | null;
  local: boolean; // no foreign number — a buyer in Bangladesh
  // Numbers that were in the row but neither client nor recipient (a second
  // foreign number, an alternative BD number) — kept for search.
  extra: ParsedPhone[];
}

export function decideParties(
  customerCell: unknown,
  recipientCell: unknown
): RowParties {
  const fromCustomer = extractPhones(customerCell);
  const fromRecipient = extractPhones(recipientCell);
  const all = [...fromCustomer, ...fromRecipient];

  const foreign = all.filter((p) => p.kind === "FOREIGN");
  const recipient =
    fromRecipient.find((p) => p.kind === "BD") ??
    fromCustomer.find((p) => p.kind === "BD") ??
    null;

  let client: ParsedPhone | null = foreign[0] ?? null;
  let local = false;
  if (!client) {
    const customerBd = fromCustomer.find((p) => p.kind === "BD");
    client = customerBd ?? recipient;
    local = client != null;
  }

  const used = new Set([client, recipient].filter(Boolean));
  const extra: ParsedPhone[] = [];
  const seen = new Set<string>();
  for (const p of all) {
    if (used.has(p)) continue;
    const k = p.e164 ?? `local:${p.local}`;
    const ck = client ? client.e164 ?? `local:${client.local}` : "";
    const rk = recipient ? recipient.e164 ?? "" : "";
    if (k === ck || k === rk || seen.has(k)) continue;
    seen.add(k);
    extra.push(p);
  }
  return { client, recipient, local, extra };
}

// A number as staff dial it: "+966 53 000 1111" isn't needed — WhatsApp and
// phones take the compact E.164 — but the list shows it with the code split
// off for reading.
export function formatPhone(e164OrLocal: string): string {
  if (!e164OrLocal.startsWith("+")) return e164OrLocal;
  if (e164OrLocal.startsWith("+880")) return `+880 ${e164OrLocal.slice(4)}`;
  const body = e164OrLocal.slice(1);
  const dc = DIAL_CODES_BY_LENGTH.find((d) => body.startsWith(d.code));
  return dc ? `+${dc.code} ${body.slice(dc.code.length)}` : e164OrLocal;
}
