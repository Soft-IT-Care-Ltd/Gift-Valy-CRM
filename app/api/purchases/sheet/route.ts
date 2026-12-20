import { prisma } from "@/lib/db";
import { AuthzError, apiError, requirePermission } from "@/lib/authz";
import { purchaseDraftSchema } from "@/lib/purchase-drafts";
import { renderSheetImage, renderSheetPdf, type SheetLine } from "@/lib/purchase-sheet";

// 20 Dec 2026 (owner) — the New purchase form as a requirement sheet: a PDF
// (?format=pdf) or a PNG image (?format=png), made from what is on the form
// right now (saved or not). Product names come from the catalog; extra items
// keep the typed name. Empty lines (no product / no name, qty 0) are left out.
export async function POST(req: Request) {
  try {
    await requirePermission("purchases.create");
    const format = new URL(req.url).searchParams.get("format") === "png" ? "png" : "pdf";
    const data = purchaseDraftSchema.parse(await req.json());
    const ids = [...new Set(data.lines.map((l) => l.productId))];
    const products = new Map(
      (
        await prisma.product.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true, sku: true, unit: true },
        })
      ).map((p) => [p.id, p])
    );
    const lines: SheetLine[] = [
      ...data.lines
        .filter((l) => l.qty > 0 && products.has(l.productId))
        .map((l) => {
          const p = products.get(l.productId)!;
          return { name: p.name, sku: p.sku, unit: p.unit, qty: l.qty, unitCost: l.unitCost, extra: false };
        }),
      ...data.extras
        .filter((x) => x.name && x.qty > 0)
        .map((x) => ({ name: x.name, sku: null, unit: null, qty: x.qty, unitCost: x.unitCost, extra: true })),
    ];
    if (lines.length === 0) throw new AuthzError(400, "Add at least one line with a quantity");
    const sheet = {
      title: data.title ?? null,
      supplierName: data.supplierName,
      date: data.purchaseDate ?? null,
      notes: data.notes ?? null,
      lines,
      generatedAt: new Date(),
    };
    const body = format === "png" ? await renderSheetImage(sheet) : await renderSheetPdf(sheet);
    const stamp = (data.purchaseDate ?? new Date().toISOString().slice(0, 10)).replace(/-/g, "");
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": format === "png" ? "image/png" : "application/pdf",
        "Content-Disposition": `attachment; filename="requirement-sheet-${stamp}.${format}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return apiError(e);
  }
}
