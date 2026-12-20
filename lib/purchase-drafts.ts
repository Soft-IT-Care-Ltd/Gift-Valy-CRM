import { z } from "zod";

// 20 Dec 2026 (owner) — a requirement sheet kept as a draft (purchase_drafts)
// and the sheet's PDF / image. Shared by the draft routes and the sheet route.

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One product line; unitCost null = price not known yet. */
export const draftLineSchema = z.object({
  productId: z.number().int().positive(),
  qty: z.number().int().min(0).max(1_000_000),
  unitCost: z.number().min(0).nullable(),
});

/** One hand-typed line (not in the product list). */
export const draftExtraSchema = z.object({
  name: z.string().trim().max(200),
  qty: z.number().int().min(0).max(1_000_000),
  unitCost: z.number().min(0).nullable(),
});

export const purchaseDraftSchema = z.object({
  title: z
    .string()
    .max(120)
    .nullable()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : null)),
  supplierName: z.string().trim().max(200).default(""),
  purchaseDate: ymd.nullable().optional(),
  notes: z
    .string()
    .max(2000)
    .nullable()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : null)),
  lines: z.array(draftLineSchema).max(500),
  extras: z.array(draftExtraSchema).max(100).default([]),
});

export type PurchaseDraftInput = z.infer<typeof purchaseDraftSchema>;
export type DraftLine = z.infer<typeof draftLineSchema>;
export type DraftExtra = z.infer<typeof draftExtraSchema>;

/** Stored JSON → lines, dropping anything malformed. */
export function parseDraftLines(json: unknown): DraftLine[] {
  const r = z.array(draftLineSchema).safeParse(json);
  return r.success ? r.data : [];
}

export function parseDraftExtras(json: unknown): DraftExtra[] {
  const r = z.array(draftExtraSchema).safeParse(json);
  return r.success ? r.data : [];
}
