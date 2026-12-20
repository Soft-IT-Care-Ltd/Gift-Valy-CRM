import path from "node:path";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import * as fontkit from "fontkit";

// ============ 20 Dec 2026 (owner) — the requirement sheet as PDF / image ============
//
// The New purchase form (pre-filled from the Requirement Planner, edited by
// hand) downloads as a PDF or a PNG to send to a supplier or keep. Text is
// rendered by sharp (Pango + HarfBuzz) like the wishing cards (lib/print-card),
// so Bangla product names shape correctly; the PDF places the same page images
// on A4, so the PDF and the image always look the same.

const FONT_DIR = path.join(/* turbopackIgnore: true */ process.cwd(), "public", "fonts");
const FONT_REGULAR = path.join(FONT_DIR, "NotoSansBengali-Regular.ttf");
const FONT_BOLD = path.join(FONT_DIR, "NotoSansBengali-Bold.ttf");

const DPI = 150;
/** A4 at 150 DPI. */
const PAGE_W = 1240;
const PAGE_H = 1754;
const MARGIN = 70;
const INNER_W = PAGE_W - 2 * MARGIN;
const PAD = 12;

const INK = "#111827";
const MUTED = "#6b7280";
const BORDER = "#d1d5db";
const HEAD_FILL = "#f3f4f6";
const BRAND = "#be185d";

export interface SheetLine {
  /** Product name, or the hand-typed name of an extra item. */
  name: string;
  /** SKU for a product; null for an extra item. */
  sku: string | null;
  unit: string | null;
  qty: number;
  /** Null = price not set yet. */
  unitCost: number | null;
  extra: boolean;
}

export interface SheetData {
  title: string | null;
  supplierName: string;
  /** YYYY-MM-DD or null. */
  date: string | null;
  notes: string | null;
  lines: SheetLine[];
  /** When the sheet was made — printed at the bottom. */
  generatedAt: Date;
}

const familyCache = new Map<string, string>();
function fontFamily(file: string): string {
  let family = familyCache.get(file);
  if (!family) {
    const opened = fontkit.openSync(file);
    const font = "fonts" in opened ? opened.fonts[0] : opened;
    family = `${font.familyName} ${font.subfamilyName}`.trim();
    familyCache.set(file, family);
  }
  return family;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

interface Block {
  buf: Buffer;
  width: number;
  height: number;
}

/** One text block (Pango markup already escaped), wrapped to `width` px. */
async function text(
  markup: string,
  opts: { pt: number; bold?: boolean; color?: string; width: number; align?: "left" | "centre" | "right" }
): Promise<Block | null> {
  if (!markup.trim()) return null;
  const file = opts.bold ? FONT_BOLD : FONT_REGULAR;
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${opts.color ?? INK}">${markup}</span>`,
      font: `${fontFamily(file)} ${opts.pt}`,
      fontfile: file,
      width: opts.width,
      dpi: DPI,
      rgba: true,
      wrap: "word-char",
      align: opts.align ?? "left",
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { buf: data, width: info.width, height: info.height };
}

/** ৳ with en-IN grouping, decimals only when present (same as the invoice). */
export function sheetMoney(n: number): string {
  const opts =
    Math.round(n * 100) % 100 === 0
      ? undefined
      : ({ minimumFractionDigits: 2, maximumFractionDigits: 2 } as const);
  return `৳${n.toLocaleString("en-IN", opts)}`;
}

function fmtDate(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
}

// Table columns (x offset, width) inside the page margins.
const COLS = {
  no: { x: 0, w: 60 },
  item: { x: 60, w: 560 },
  qty: { x: 620, w: 160 },
  price: { x: 780, w: 160 },
  total: { x: 940, w: INNER_W - 940 },
};

/** A horizontal band of the sheet: an image strip INNER_W wide. */
interface Band {
  height: number;
  parts: { input: Buffer; left: number; top: number }[];
  /** Filled background + borders, drawn first (SVG, no text). */
  svg?: string;
}

function rectSvg(w: number, h: number, inner: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inner}</svg>`;
}

async function rowBand(
  cells: { col: keyof typeof COLS; markup: string; bold?: boolean; color?: string; align?: "left" | "right" | "centre"; pt?: number }[],
  opts: { fill?: string; minHeight?: number } = {}
): Promise<Band> {
  const rendered = await Promise.all(
    cells.map(async (c) => ({
      c,
      b: await text(c.markup, {
        pt: c.pt ?? 10,
        bold: c.bold,
        color: c.color,
        width: COLS[c.col].w - 2 * PAD,
        align: c.align,
      }),
    }))
  );
  const height = Math.max(opts.minHeight ?? 0, ...rendered.map((r) => (r.b ? r.b.height : 0))) + 2 * PAD;
  const parts = rendered
    .filter((r) => r.b)
    .map(({ c, b }) => {
      const col = COLS[c.col];
      const left =
        c.align === "right"
          ? col.x + col.w - PAD - b!.width
          : c.align === "centre"
            ? col.x + Math.round((col.w - b!.width) / 2)
            : col.x + PAD;
      return { input: b!.buf, left: Math.max(col.x, left), top: PAD };
    });
  const fill = opts.fill ? `<rect x="0" y="0" width="${INNER_W}" height="${height}" fill="${opts.fill}"/>` : "";
  const svg = rectSvg(
    INNER_W,
    height,
    `${fill}<rect x="0" y="${height - 1}" width="${INNER_W}" height="1" fill="${BORDER}"/>`
  );
  return { height, parts, svg };
}

async function freeBand(blocks: (Block | null)[], gap = 6): Promise<Band> {
  const parts: Band["parts"] = [];
  let y = 0;
  for (const b of blocks) {
    if (!b) continue;
    parts.push({ input: b.buf, left: 0, top: y });
    y += b.height + gap;
  }
  return { height: Math.max(y, 1), parts };
}

async function bandImage(band: Band): Promise<Buffer> {
  const base = band.svg
    ? sharp(Buffer.from(band.svg))
    : sharp({ create: { width: INNER_W, height: band.height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } });
  return base.composite(band.parts).png().toBuffer();
}

/** The sheet as bands: header (page 1 only), table head (every page), rows, totals. */
async function buildBands(data: SheetData) {
  const meta = [
    data.supplierName ? `Supplier / সাপ্লায়ার: <b>${esc(data.supplierName)}</b>` : null,
    data.date ? `Date / তারিখ: <b>${esc(fmtDate(data.date))}</b>` : null,
  ].filter(Boolean);
  const header = await freeBand([
    await text(`Gift Valy`, { pt: 11, bold: true, color: BRAND, width: INNER_W }),
    await text(
      `${esc(data.title || "Purchase requirement sheet")} <span size="smaller" foreground="${MUTED}">/ ক্রয়ের তালিকা</span>`,
      { pt: 18, bold: true, width: INNER_W }
    ),
    meta.length ? await text(meta.join("     "), { pt: 10, width: INNER_W }) : null,
    data.notes ? await text(`Note: ${esc(data.notes)}`, { pt: 9.5, color: MUTED, width: INNER_W }) : null,
  ]);
  header.height += 14;

  const head = await rowBand(
    [
      { col: "no", markup: "#", bold: true, align: "centre" },
      { col: "item", markup: "Item / পণ্য", bold: true },
      { col: "qty", markup: "Qty", bold: true, align: "right" },
      { col: "price", markup: "Unit price", bold: true, align: "right" },
      { col: "total", markup: "Total", bold: true, align: "right" },
    ],
    { fill: HEAD_FILL }
  );

  let total = 0;
  let unpriced = 0;
  const rows: Band[] = [];
  for (const [i, l] of data.lines.entries()) {
    const lineTotal = l.unitCost == null ? null : Math.round(l.qty * l.unitCost * 100) / 100;
    if (lineTotal == null) unpriced++;
    else total += lineTotal;
    const sub = l.extra
      ? `<span size="smaller" foreground="${MUTED}">extra item / অতিরিক্ত</span>`
      : l.sku
        ? `<span size="smaller" foreground="${MUTED}">${esc(l.sku)}</span>`
        : "";
    rows.push(
      await rowBand([
        { col: "no", markup: String(i + 1), align: "centre", color: MUTED },
        { col: "item", markup: `${esc(l.name)}${sub ? `\n${sub}` : ""}` },
        { col: "qty", markup: `${l.qty}${l.unit ? ` ${esc(l.unit)}` : ""}`, align: "right" },
        { col: "price", markup: l.unitCost == null ? "—" : sheetMoney(l.unitCost), align: "right" },
        { col: "total", markup: lineTotal == null ? "—" : sheetMoney(lineTotal), align: "right", bold: true },
      ])
    );
  }
  total = Math.round(total * 100) / 100;

  const totals = await rowBand(
    [
      {
        col: "item",
        markup: `${data.lines.length} line${data.lines.length === 1 ? "" : "s"}${
          unpriced ? ` <span foreground="${MUTED}">· ${unpriced} without a price</span>` : ""
        }`,
      },
      { col: "price", markup: "Total / মোট", bold: true, align: "right" },
      { col: "total", markup: sheetMoney(total), bold: true, align: "right", pt: 11 },
    ],
    { fill: HEAD_FILL }
  );
  const stamp = data.generatedAt.toLocaleString("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const footer = await freeBand([
    await text(`Made ${esc(stamp)} (Dhaka) · Gift Valy CRM`, { pt: 8, color: MUTED, width: INNER_W }),
  ]);
  // A little air between the totals row and the stamp.
  for (const p of footer.parts) p.top += 10;
  footer.height += 20;
  return { header, head, rows, totals, footer, total, unpriced };
}

async function compose(height: number, placed: { band: Band; top: number }[]): Promise<Buffer> {
  const layers = await Promise.all(
    placed.map(async ({ band, top }) => ({ input: await bandImage(band), left: MARGIN, top }))
  );
  return sharp({ create: { width: PAGE_W, height, channels: 3, background: "#ffffff" } })
    .composite(layers)
    .png()
    .toBuffer();
}

/** The whole sheet as ONE PNG (A4 wide, as tall as the list). */
export async function renderSheetImage(data: SheetData): Promise<Buffer> {
  const b = await buildBands(data);
  const order = [b.header, b.head, ...b.rows, b.totals, b.footer];
  let y = MARGIN;
  const placed = order.map((band) => {
    const at = { band, top: y };
    y += band.height;
    return at;
  });
  return compose(Math.max(y + MARGIN, 600), placed);
}

/** The sheet as A4 page images (table head repeated on every page). */
export async function renderSheetPages(data: SheetData): Promise<Buffer[]> {
  const b = await buildBands(data);
  const bottom = PAGE_H - MARGIN;
  const pages: { band: Band; top: number }[][] = [];
  let page: { band: Band; top: number }[] = [];
  let y = MARGIN;
  const startPage = () => {
    page = [];
    pages.push(page);
    y = MARGIN;
    page.push({ band: b.head, top: y });
    y += b.head.height;
  };
  pages.push(page);
  page.push({ band: b.header, top: y });
  y += b.header.height;
  page.push({ band: b.head, top: y });
  y += b.head.height;
  for (const row of b.rows) {
    if (y + row.height > bottom) startPage();
    page.push({ band: row, top: y });
    y += row.height;
  }
  for (const band of [b.totals, b.footer]) {
    if (y + band.height > bottom) startPage();
    page.push({ band, top: y });
    y += band.height;
  }
  return Promise.all(pages.map((p) => compose(PAGE_H, p)));
}

/** The sheet as an A4 PDF (the page images at their real size). */
export async function renderSheetPdf(data: SheetData): Promise<Buffer> {
  const pages = await renderSheetPages(data);
  const A4 = { w: 595.28, h: 841.89 };
  const doc = new PDFDocument({
    size: [A4.w, A4.h],
    margin: 0,
    autoFirstPage: false,
    info: { Title: data.title || "Purchase requirement sheet", Producer: "Gift Valy" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const png of pages) {
    doc.addPage({ size: [A4.w, A4.h], margin: 0 });
    doc.image(png, 0, 0, { width: A4.w, height: A4.h });
  }
  doc.end();
  return done;
}
