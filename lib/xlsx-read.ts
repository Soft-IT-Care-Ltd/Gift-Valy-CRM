import { inflateRawSync } from "node:zlib";

// Customer list import — a small, dependency-free .xlsx reader (server only).
//
// Enough of the format to read what Google Sheets ("File → Download →
// Microsoft Excel") and the Steadfast consignment export produce: every
// worksheet's cell VALUES (shared strings, inline strings, numbers, booleans,
// cached formula results), with date-formatted numbers turned into
// "YYYY-MM-DD" / "YYYY-MM-DD HH:MM". No formulas, styles or charts.
// A .csv upload goes through parseCsv instead.

export type Cell = string | number | boolean | null;

export interface SheetData {
  name: string;
  rows: Cell[][]; // row 0 = spreadsheet row 1; trailing empty rows dropped
}

// Upload limits: a whole order sheet is a few MB; refuse anything that
// inflates beyond this (zip bomb guard).
const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;

export class XlsxError extends Error {}

// ---------------------------------------------------------------- zip

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

function readZipEntries(buf: Buffer): Map<string, ZipEntry> {
  // End of central directory: last 0x06054b50 within the final 64 KiB + 22.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new XlsxError("Not an Excel (.xlsx) file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new XlsxError("The Excel file is damaged");
    }
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    entries.set(name, { name, method, compressedSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipFile(buf: Buffer, e: ZipEntry, budget: { left: number }): string {
  const p = e.localOffset;
  if (buf.readUInt32LE(p) !== 0x04034b50) {
    throw new XlsxError("The Excel file is damaged");
  }
  const nameLen = buf.readUInt16LE(p + 26);
  const extraLen = buf.readUInt16LE(p + 28);
  const start = p + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + e.compressedSize);
  if (e.size > budget.left) throw new XlsxError("The Excel file is too large");
  let out: Buffer;
  if (e.method === 0) out = Buffer.from(data);
  else if (e.method === 8) {
    out = inflateRawSync(data, { maxOutputLength: budget.left });
  } else throw new XlsxError("Unsupported Excel compression");
  budget.left -= out.length;
  return out.toString("utf8");
}

// ---------------------------------------------------------------- xml

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXml(s: string): string {
  return s
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, ent: string) => {
      if (ent[0] === "#") {
        const code =
          ent[1] === "x" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : "";
      }
      return ENTITIES[ent] ?? "";
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    );
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : null;
}

// Text of an <si> / <is>: every <t> outside phonetic runs (<rPh>).
function richText(xml: string): string {
  const noPh = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(noPh))) out += m[1] ? decodeXml(m[1]) : "";
  return out;
}

// Column letters → 0-based index ("A" → 0, "AA" → 26).
function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

// Built-in number formats that are dates/times (ECMA-376 §18.8.30).
const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function isDateFormatCode(code: string): boolean {
  const stripped = code
    .replace(/"[^"]*"/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\./g, "");
  return /[dmyhs]/i.test(stripped) && !/^[#0.,%\s]*$/.test(stripped);
}

// Excel serial day (1900 system) → "YYYY-MM-DD" or "YYYY-MM-DD HH:MM".
export function excelSerialToText(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const ymd = d.toISOString().slice(0, 10);
  const frac = serial - Math.floor(serial);
  if (Math.abs(frac) < 1e-9) return ymd;
  return `${ymd} ${d.toISOString().slice(11, 16)}`;
}

// ---------------------------------------------------------------- read

export function readXlsx(buf: Buffer): SheetData[] {
  const entries = readZipEntries(buf);
  const budget = { left: MAX_UNZIPPED_BYTES };
  const file = (name: string): string | null => {
    const e = entries.get(name);
    return e ? readZipFile(buf, e, budget) : null;
  };

  const workbook = file("xl/workbook.xml");
  if (!workbook) throw new XlsxError("Not an Excel (.xlsx) file");
  const rels = file("xl/_rels/workbook.xml.rels") ?? "";
  const relTarget = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) {
      relTarget.set(
        id,
        target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`
      );
    }
  }

  // Shared strings.
  const shared: string[] = [];
  const sst = file("xl/sharedStrings.xml");
  if (sst) {
    for (const m of sst.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) {
      shared.push(m[1] ? richText(m[1]) : "");
    }
  }

  // Which cell styles are dates.
  const dateStyle = new Set<number>();
  const styles = file("xl/styles.xml");
  if (styles) {
    const customDate = new Set<number>();
    for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) {
      const id = Number(attr(m[0], "numFmtId"));
      const code = attr(m[0], "formatCode") ?? "";
      if (isDateFormatCode(code)) customDate.add(id);
    }
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
    if (xfs) {
      let i = 0;
      for (const m of xfs[1].matchAll(/<xf\b[^>]*>/g)) {
        const id = Number(attr(m[0], "numFmtId") ?? "0");
        if (BUILTIN_DATE_FMTS.has(id) || customDate.has(id)) dateStyle.add(i);
        i++;
      }
    }
  }

  const sheets: SheetData[] = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], "name") ?? `Sheet${sheets.length + 1}`;
    const rid = attr(m[0], "r:id");
    const path = rid ? relTarget.get(rid) : null;
    const xml = path ? file(path) : null;
    if (!xml) continue;
    sheets.push({ name, rows: parseSheet(xml, shared, dateStyle) });
  }
  return sheets;
}

function parseSheet(xml: string, shared: string[], dateStyle: Set<number>): Cell[][] {
  const rows: Cell[][] = [];
  const rowRe = /<row\b([^>]*)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm: RegExpExecArray | null;
  let nextRow = 0;
  while ((rm = rowRe.exec(xml))) {
    const r = attr(rm[1], "r");
    const rowIdx = r ? Number(r) - 1 : nextRow;
    nextRow = rowIdx + 1;
    const body = rm[2] ?? "";
    const row: Cell[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let nextCol = 0;
    while ((cm = cellRe.exec(body))) {
      const ref = attr(cm[1], "r");
      const col = ref ? colIndex(ref) : nextCol;
      nextCol = col + 1;
      const t = attr(cm[1], "t");
      const s = Number(attr(cm[1], "s") ?? "-1");
      const inner = cm[2] ?? "";
      const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
      const v = vm ? decodeXml(vm[1]) : null;
      let value: Cell = null;
      if (t === "s") value = v != null ? shared[Number(v)] ?? "" : null;
      else if (t === "inlineStr") value = richText(inner);
      else if (t === "str" || t === "e") value = v;
      else if (t === "b") value = v === "1";
      else if (v != null && v !== "") {
        const n = Number(v);
        if (!Number.isFinite(n)) value = v;
        else value = dateStyle.has(s) ? excelSerialToText(n) : n;
      }
      if (value === "") value = null;
      if (value !== null) row[col] = value;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
    rows[rowIdx] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  while (rows.length && rows[rows.length - 1].every((c) => c == null)) rows.pop();
  return rows;
}

// RFC 4180 CSV (a sheet downloaded as .csv, or Excel's "Save as CSV").
export function parseCsv(text: string): Cell[][] {
  const src = text.replace(/^﻿/, "");
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const endField = () => {
    row.push(field === "" ? null : field);
    field = "";
  };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i++;
    } else if (ch === ",") {
      endField();
      i++;
    } else if (ch === "\r" || ch === "\n") {
      endField();
      rows.push(row);
      row = [];
      i += ch === "\r" && src[i + 1] === "\n" ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== "" || row.length) {
    endField();
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1].every((c) => c == null)) rows.pop();
  return rows;
}

// One uploaded file → its sheets (a CSV is one sheet named after the file).
export function readTableFile(name: string, buf: Buffer): SheetData[] {
  const lower = name.toLowerCase();
  if (lower.endsWith(".csv")) {
    return [{ name: name.replace(/\.csv$/i, ""), rows: parseCsv(buf.toString("utf8")) }];
  }
  if (lower.endsWith(".xlsx") || buf.readUInt32LE(0) === 0x04034b50) {
    return readXlsx(buf);
  }
  throw new XlsxError("Upload an Excel (.xlsx) or CSV file");
}
