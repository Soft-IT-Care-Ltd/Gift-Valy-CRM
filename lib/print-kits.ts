import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthzError } from "./authz";
import {
  packagePrintKitNeeds,
  productPrintKitNeeds,
  selectionsFromJson,
  type BomCatalog,
} from "./bom";
import { loadBomCatalog } from "./bom-db";
import { DEFAULT_PRINT_KIT, kitProgress, normalizePrintKit, type PrintKitSpec } from "./print-kit";
import type { CardSlot } from "./print-layouts";

// ============ PHOTO_PRINT.md PP-2 — print kits on an order ============
//
// One order_print_kits row per unit of a kit-carrying product on the order:
// a package line of qty 2 holding one Customize Chocolate Box = 2 kits.
//
// Kits hang off the ORDER, not order_items: every order edit deletes and
// recreates all items (applyOrderEdit), so a kit is matched back by its
// source_key — the line's item (+ which occurrence of it, for the rare order
// that lists the same item twice), the product's path inside the BOM, and the
// unit number:  "K12.1/K7/P5#2"  =  package 12, first such line, sub-package
// 7, product 5, second unit. Matching kits keep their row (and, from PP-4,
// their photos and cards); the kit spec is frozen when the kit is created, so
// a later change to the product never changes an existing order.

/** products.print_kit write value: a valid kit, or SQL NULL for none (an
 *  empty kit — no photos, no cards — is "none"). */
export function printKitColumn(
  input: unknown
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  const kit = normalizePrintKit(input);
  return kit ? (kit as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
}

export interface OrderLineForKits {
  itemType: "PRODUCT" | "PACKAGE";
  productId: number | null;
  packageId: number | null;
  qty: number;
  choiceSelections: unknown;
}

export interface DesiredPrintKit {
  sourceKey: string;
  /** The kit-carrying product, or (packageId) a package's own kit. */
  productId: number | null;
  packageId: number | null;
  spec: PrintKitSpec;
}

/** Every kit the order's lines need, in line order. Pure — lines must be in
 *  their saved order (order_items by id) so occurrence numbers stay stable. */
export function desiredPrintKits(
  catalog: BomCatalog,
  lines: OrderLineForKits[]
): DesiredPrintKit[] {
  const seen = new Map<string, number>();
  const kits: DesiredPrintKit[] = [];
  for (const line of lines) {
    // Ad-hoc custom lines carry neither id — nothing to inherit.
    const root =
      line.itemType === "PACKAGE" && line.packageId
        ? `K${line.packageId}`
        : line.itemType === "PRODUCT" && line.productId
          ? `P${line.productId}`
          : null;
    if (!root) continue;
    const occurrence = (seen.get(root) ?? 0) + 1;
    seen.set(root, occurrence);
    const needs =
      line.itemType === "PACKAGE"
        ? packagePrintKitNeeds(catalog, line.packageId!, selectionsFromJson(line.choiceSelections))
        : productPrintKitNeeds(catalog, line.productId!);
    for (const need of needs) {
      const units = need.units * line.qty;
      for (let u = 1; u <= units; u++) {
        kits.push({
          sourceKey: `${root}.${occurrence}/${need.path}#${u}`,
          productId: need.productId,
          packageId: need.packageId,
          spec: need.kit,
        });
      }
    }
  }
  return kits;
}

// ---------- 20 Dec 2026 — the order's own Photo card / Wishing card ----------
//
// Owner, 20 Dec 2026: photos and wishing cards are no longer set per product;
// the Sales Executive adds them on the order, as an option of the order: a
// Photo card, a Wishing card, both or neither. That is ONE kit per order with
// source_key ORDER_KIT_KEY and neither product nor package. It is never
// derived from the order's lines, so syncPrintKits leaves it alone.

export const ORDER_KIT_KEY = "ORDER#1";

export const isOrderKitKey = (key: string) => key === ORDER_KIT_KEY;

/** What the SE picks on the order: photos on/off and which wishing cards. */
export const orderPrintAddonSchema = z.object({
  photos: z.boolean(),
  cards: z.array(z.enum(["CARD_1", "CARD_2"])).max(2),
});
export type OrderPrintAddon = z.infer<typeof orderPrintAddonSchema>;

/** The addon → the kit spec. Photos are the frame's maximum (10 big + 4
 *  small, the old Customize Chocolate Box kit); fewer photos still print.
 *  Null = nothing picked. */
export function orderAddonSpec(addon: OrderPrintAddon): PrintKitSpec | null {
  return normalizePrintKit({
    photos: addon.photos ? DEFAULT_PRINT_KIT.photos : { PHOTO_L: 0, PHOTO_S: 0 },
    cards: addon.cards,
  });
}

/** Creates or changes the order's own kit (inside the caller's transaction).
 *  Refuses to drop a part that already holds photos or cards — those are
 *  removed on the kit first. Removing everything deletes an empty kit. */
export async function setOrderAddonKit(
  tx: Prisma.TransactionClient,
  orderId: number,
  addon: OrderPrintAddon
): Promise<{ kitId: number | null; before: PrintKitSpec | null; after: PrintKitSpec | null }> {
  const spec = orderAddonSpec(addon);
  const existing = await tx.orderPrintKit.findUnique({
    where: { orderId_sourceKey: { orderId, sourceKey: ORDER_KIT_KEY } },
    select: {
      id: true,
      spec: true,
      photos: { select: { id: true } },
      cards: { select: { slot: true } },
    },
  });
  const before = existing ? normalizePrintKit(existing.spec) : null;
  if (!existing) {
    if (!spec) return { kitId: null, before, after: null };
    const kit = await tx.orderPrintKit.create({
      data: { orderId, sourceKey: ORDER_KIT_KEY, spec: spec as unknown as Prisma.InputJsonValue },
      select: { id: true },
    });
    return { kitId: kit.id, before, after: spec };
  }
  if (!spec?.photos.PHOTO_L && !spec?.photos.PHOTO_S && existing.photos.length > 0) {
    throw new AuthzError(
      400,
      "আগে ছবিগুলো মুছুন, তারপর ফটো কার্ড বাদ দিন / Remove the photos first, then turn the Photo card off"
    );
  }
  const keptCards = spec?.cards ?? [];
  if (existing.cards.some((c) => !keptCards.includes(c.slot as CardSlot))) {
    throw new AuthzError(
      400,
      "আগে কার্ডটা মুছুন, তারপর বাদ দিন / Clear that wishing card first, then turn it off"
    );
  }
  if (!spec) {
    await tx.orderPrintKit.delete({ where: { id: existing.id } });
    return { kitId: null, before, after: null };
  }
  await tx.orderPrintKit.update({
    where: { id: existing.id },
    data: { spec: spec as unknown as Prisma.InputJsonValue, orphanedAt: null },
  });
  await refreshKit(tx, existing.id);
  return { kitId: existing.id, before, after: spec };
}

/**
 * Brings the order's kits in line with its current items — call inside the
 * same transaction that wrote the items (order create, every edit path).
 *  - new kits are created (spec frozen from the product's current kit);
 *  - a kit whose line is gone is deleted when empty; when it already holds
 *    photos or cards, its content MOVES to a newly created kit of the same
 *    product (the SE swapped one package for another), else the kit is kept
 *    and marked orphaned ("Line removed") for Admin/Manager to clear;
 *  - an orphaned kit whose line comes back is un-orphaned.
 */
export async function syncPrintKits(
  tx: Prisma.TransactionClient,
  orderId: number,
  catalog?: BomCatalog,
  /** 20 Dec 2026 — create NEW kits from the products' stored kits. Only the
   *  website does (its Customize section still reads them); in the CRM the SE
   *  adds the order's own kit instead, and an existing product kit is only
   *  kept (matched back), never added. */
  opts: { createFromCatalog?: boolean } = {}
): Promise<{ created: number; removed: number; moved: number; orphaned: number }> {
  const [items, existing] = await Promise.all([
    tx.orderItem.findMany({
      where: { orderId },
      orderBy: { id: "asc" },
      select: {
        itemType: true,
        productId: true,
        packageId: true,
        qty: true,
        choiceSelections: true,
      },
    }),
    tx.orderPrintKit.findMany({
      orderBy: { id: "asc" },
      // The order's own kit (ORDER_KIT_KEY) is not the lines' business.
      where: { orderId, sourceKey: { not: ORDER_KIT_KEY } },
      select: { id: true, sourceKey: true, productId: true, packageId: true, status: true, photoCount: true, cardCount: true, orphanedAt: true },
    }),
  ]);
  const derived = desiredPrintKits(catalog ?? (await loadBomCatalog(tx)), items);
  const existingKeys = new Set(existing.map((k) => k.sourceKey));
  const desired = opts.createFromCatalog
    ? derived
    : derived.filter((k) => existingKeys.has(k.sourceKey));
  const want = new Set(desired.map((k) => k.sourceKey));
  const have = new Set(existing.map((k) => k.sourceKey));

  const created: { id: number; productId: number | null; packageId: number | null }[] = [];
  for (const k of desired.filter((d) => !have.has(d.sourceKey))) {
    created.push(
      await tx.orderPrintKit.create({
        data: {
          orderId,
          sourceKey: k.sourceKey,
          productId: k.productId,
          packageId: k.packageId,
          spec: k.spec as unknown as Prisma.InputJsonValue,
        },
        select: { id: true, productId: true, packageId: true },
      })
    );
  }

  let removed = 0;
  let moved = 0;
  let orphaned = 0;
  const claimed = new Set<number>();
  for (const kit of existing) {
    if (want.has(kit.sourceKey)) {
      if (kit.orphanedAt) {
        await tx.orderPrintKit.update({ where: { id: kit.id }, data: { orphanedAt: null } });
      }
      continue;
    }
    if (kit.photoCount + kit.cardCount === 0) {
      await tx.orderPrintKit.delete({ where: { id: kit.id } });
      removed++;
      continue;
    }
    // Same source: the same product, or the same package's own kit.
    const target = created.find(
      (c) => c.productId === kit.productId && c.packageId === kit.packageId && !claimed.has(c.id)
    );
    if (target) {
      claimed.add(target.id);
      await tx.orderPrintPhoto.updateMany({ where: { kitId: kit.id }, data: { kitId: target.id } });
      await tx.orderPrintCard.updateMany({ where: { kitId: kit.id }, data: { kitId: target.id } });
      await tx.orderPrintKit.delete({ where: { id: kit.id } });
      await refreshKit(tx, target.id);
      // Moved after it was printed: Packing must reprint (PP-7).
      if (kit.status === "PRINTED" || kit.status === "CHANGED_AFTER_PRINT") {
        await tx.orderPrintKit.update({ where: { id: target.id }, data: { status: "CHANGED_AFTER_PRINT" } });
      }
      moved++;
    } else if (!kit.orphanedAt) {
      await tx.orderPrintKit.update({ where: { id: kit.id }, data: { orphanedAt: new Date() } });
      orphaned++;
    }
  }
  return { created: created.length, removed, moved, orphaned };
}

/**
 * Recounts a kit's photos and cards and sets its status: PENDING until the
 * kit can print (kitProgress — every card in; photos optional next to cards,
 * one needed in a photos-only kit), then READY. Once printed, any change (`changed`)
 * makes it CHANGED_AFTER_PRINT — Packing must reprint (PP-7).
 */
export async function refreshKit(
  tx: Prisma.TransactionClient,
  kitId: number,
  opts: { changed?: boolean } = {}
) {
  const kit = await tx.orderPrintKit.findUniqueOrThrow({
    where: { id: kitId },
    select: { spec: true, status: true, _count: { select: { photos: true, cards: true } } },
  });
  const spec = normalizePrintKit(kit.spec);
  const photos = kit._count.photos;
  const cards = kit._count.cards;
  const complete = spec ? kitProgress(spec, photos, cards).state === "READY" : true;
  const printed = kit.status === "PRINTED" || kit.status === "CHANGED_AFTER_PRINT";
  const status = printed
    ? opts.changed
      ? "CHANGED_AFTER_PRINT"
      : kit.status
    : complete
      ? "READY"
      : "PENDING";
  return tx.orderPrintKit.update({
    where: { id: kitId },
    data: { photoCount: photos, cardCount: cards, status },
    select: { id: true, status: true, photoCount: true, cardCount: true },
  });
}
