// PHOTO_PRINT.md PP-2 — the print kit a product carries: how many customer
// photos of each size and which wishing cards ONE unit needs. Client-safe
// (the product form uses it); stored as products.print_kit and frozen onto
// order_print_kits.spec_snapshot when an order line is saved.
import { z } from "zod";
import {
  PRINT_LAYOUTS,
  layoutSlotCounts,
  type CardSlot,
  type PhotoSlot,
} from "./print-layouts";

export interface PrintKitSpec {
  photos: Record<PhotoSlot, number>;
  cards: CardSlot[];
}

/** The Customize Chocolate Box: 10 big + 4 small photos, both cards. */
export const DEFAULT_PRINT_KIT: PrintKitSpec = {
  photos: { PHOTO_L: 10, PHOTO_S: 4 },
  cards: ["CARD_1", "CARD_2"],
};

/** A kit must fit every layout — the most of each slot all layouts hold. */
export const PRINT_KIT_MAX: Record<PhotoSlot, number> = (() => {
  const all = Object.values(PRINT_LAYOUTS).map(layoutSlotCounts);
  return {
    PHOTO_L: Math.min(...all.map((c) => c.PHOTO_L)),
    PHOTO_S: Math.min(...all.map((c) => c.PHOTO_S)),
  };
})();

const CARD_SLOTS: CardSlot[] = ["CARD_1", "CARD_2"];

/** Stored JSON → a valid kit, or null for "no kit" (also for an empty kit,
 *  malformed JSON or counts beyond what a layout can print). */
export function normalizePrintKit(json: unknown): PrintKitSpec | null {
  if (!json || typeof json !== "object") return null;
  const src = json as { photos?: Record<string, unknown>; cards?: unknown };
  const count = (slot: PhotoSlot) => {
    const v = src.photos?.[slot];
    return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= PRINT_KIT_MAX[slot]
      ? v
      : null;
  };
  const L = count("PHOTO_L");
  const S = count("PHOTO_S");
  if (L === null || S === null) return null;
  const cards = Array.isArray(src.cards)
    ? CARD_SLOTS.filter((c) => (src.cards as unknown[]).includes(c))
    : [];
  if (L + S === 0 && cards.length === 0) return null;
  return { photos: { PHOTO_L: L, PHOTO_S: S }, cards };
}

export function printKitPhotoCount(kit: PrintKitSpec): number {
  return kit.photos.PHOTO_L + kit.photos.PHOTO_S;
}

/** "10 big + 4 small photos · Card 1 + Card 2" */
export function describePrintKit(kit: PrintKitSpec): string {
  const parts: string[] = [];
  const photos = [
    kit.photos.PHOTO_L ? `${kit.photos.PHOTO_L} big` : null,
    kit.photos.PHOTO_S ? `${kit.photos.PHOTO_S} small` : null,
  ].filter(Boolean);
  if (photos.length) parts.push(`${photos.join(" + ")} photos`);
  if (kit.cards.length) parts.push(kit.cards.map((c) => (c === "CARD_1" ? "Card 1" : "Card 2")).join(" + "));
  return parts.join(" · ");
}

/** The product form's kit field (API input). An empty kit means "no kit". */
export const printKitInputSchema = z.object({
  photos: z.object({
    PHOTO_L: z.number().int().min(0).max(PRINT_KIT_MAX.PHOTO_L),
    PHOTO_S: z.number().int().min(0).max(PRINT_KIT_MAX.PHOTO_S),
  }),
  cards: z.array(z.enum(["CARD_1", "CARD_2"])).max(2),
});

// ---------- PP-4: kit progress + the wire shape of a kit ----------

export type KitState = "PHOTOS_PENDING" | "CARDS_PENDING" | "READY";

export interface KitProgress {
  photos: number;
  photosNeeded: number;
  cards: number;
  cardsNeeded: number;
  state: KitState;
}

/**
 * The kit's photo count is the frame's MAXIMUM, not a requirement: many
 * customers send fewer (12 for a 14-photo frame) and the frame works with
 * them — empty slots are simply left out of the PDF. Since 29 Nov 2026 photos
 * are fully optional when the kit has cards: a customer may send no photos at
 * all, only the wishing card(s), and the cards still print. Every card the kit
 * has is still required; a photos-only kit still needs one photo (else there
 * is nothing to print). With nothing in yet the label stays "Photos pending".
 */
export function kitProgress(kit: PrintKitSpec, photos: number, cards: number): KitProgress {
  const photosNeeded = printKitPhotoCount(kit);
  const cardsNeeded = kit.cards.length;
  const photosMin = photosNeeded > 0 && cardsNeeded === 0 ? 1 : 0;
  const state: KitState =
    photos < photosMin
      ? "PHOTOS_PENDING"
      : cards < cardsNeeded
        ? photos === 0 && cards === 0 && photosNeeded > 0
          ? "PHOTOS_PENDING"
          : "CARDS_PENDING"
        : "READY";
  return { photos, photosNeeded, cards, cardsNeeded, state };
}

/** "Photos pending 0/14" · "Cards pending 1/2" · "Ready to print" ·
 *  "Ready to print · 12/14 photos" · "Ready to print · cards only" (+ Bangla). */
export function kitProgressLabel(p: KitProgress): { en: string; bn: string } {
  if (p.state === "PHOTOS_PENDING") {
    return { en: `Photos pending ${p.photos}/${p.photosNeeded}`, bn: `ছবি বাকি ${p.photos}/${p.photosNeeded}` };
  }
  if (p.state === "CARDS_PENDING") {
    return { en: `Cards pending ${p.cards}/${p.cardsNeeded}`, bn: `কার্ড বাকি ${p.cards}/${p.cardsNeeded}` };
  }
  if (p.photos === 0 && p.photosNeeded > 0) {
    return { en: "Ready to print · cards only", bn: "প্রিন্টের জন্য তৈরি · শুধু কার্ড" };
  }
  if (p.photos < p.photosNeeded) {
    return {
      en: `Ready to print · ${p.photos}/${p.photosNeeded} photos`,
      bn: `প্রিন্টের জন্য তৈরি · ${p.photos}/${p.photosNeeded} ছবি`,
    };
  }
  return { en: "Ready to print", bn: "প্রিন্টের জন্য তৈরি" };
}

export type PrintKitStatusValue = "PENDING" | "READY" | "PRINTED" | "CHANGED_AFTER_PRINT";

export interface KitPhotoView {
  id: number;
  slot: PhotoSlot;
  position: number;
  /** Preview image (≤ 1200 px), signed-in route only. */
  url: string;
  crop: { cx: number; cy: number; zoom: number };
  /** sharp's attention point — where "Reset" puts the crop. */
  focus: { cx: number; cy: number; zoom: number };
  /** Upright size of the ORIGINAL — the crop math runs on it. */
  srcWidth: number;
  srcHeight: number;
  lowRes: boolean;
}

export interface KitCardView {
  slot: CardSlot;
  designId: number;
  designName: string;
  messageId: number | null;
  text: string;
  toName: string | null;
  fromName: string | null;
  renderUrl: string | null;
  fontPt: number | null;
}

export interface KitView {
  id: number;
  sourceKey: string;
  /** "Customize Chocolate Box — Kit 1 of 2 · Probashi Combo" */
  label: string;
  spec: PrintKitSpec;
  status: PrintKitStatusValue;
  progress: KitProgress;
  orphaned: boolean;
  printedAt: string | null;
  photos: KitPhotoView[];
  cards: KitCardView[];
}

// ---------- PP-4: one order's kits → the order-list badge ----------

export interface OrderPrintSummary {
  state: "PENDING" | "READY" | "PRINTED" | "CHANGED_AFTER_PRINT";
  /** "Photos pending 9/14" · "Cards pending" · "Ready to print" · … */
  label: string;
  labelBn: string;
}

export const PRINT_FILTERS = ["pending", "ready", "printed", "changed"] as const;
export type PrintFilter = (typeof PRINT_FILTERS)[number];
export const PRINT_FILTER_LABELS: Record<PrintFilter, string> = {
  pending: "Photos & cards pending",
  ready: "Ready to print",
  printed: "Printed",
  changed: "Changed after print",
};
export const PRINT_FILTER_STATUS: Record<PrintFilter, PrintKitStatusValue> = {
  pending: "PENDING",
  ready: "READY",
  printed: "PRINTED",
  changed: "CHANGED_AFTER_PRINT",
};

/** Kits of an order (line-removed kits excluded) → one badge; null = no kit. */
export function orderPrintSummary(
  kits: { status: string; photoCount: number; cardCount: number; spec: unknown; orphanedAt: Date | string | null }[]
): OrderPrintSummary | null {
  const live = kits.filter((k) => !k.orphanedAt);
  if (live.length === 0) return null;
  if (live.some((k) => k.status === "CHANGED_AFTER_PRINT")) {
    return { state: "CHANGED_AFTER_PRINT", label: "Changed after print — reprint", labelBn: "প্রিন্টের পর বদলেছে — আবার প্রিন্ট" };
  }
  let photos = 0;
  let photosNeeded = 0;
  let cards = 0;
  let cardsNeeded = 0;
  // Each kit is ready on its own rule (kitProgress); the badge sums the counts.
  let photosPending = false;
  let cardsPending = false;
  for (const k of live) {
    const spec = normalizePrintKit(k.spec);
    if (!spec) continue;
    const p = kitProgress(spec, k.photoCount, k.cardCount);
    photos += Math.min(p.photos, p.photosNeeded);
    photosNeeded += p.photosNeeded;
    cards += Math.min(p.cards, p.cardsNeeded);
    cardsNeeded += p.cardsNeeded;
    if (p.state === "PHOTOS_PENDING") photosPending = true;
    if (p.state === "CARDS_PENDING") cardsPending = true;
  }
  if (photosPending || cardsPending) {
    const lab = kitProgressLabel({
      photos,
      photosNeeded,
      cards,
      cardsNeeded,
      state: photosPending ? "PHOTOS_PENDING" : "CARDS_PENDING",
    });
    return { state: "PENDING", label: lab.en, labelBn: lab.bn };
  }
  if (live.every((k) => k.status === "PRINTED")) {
    return { state: "PRINTED", label: "Printed", labelBn: "প্রিন্ট হয়েছে" };
  }
  const lab = kitProgressLabel({ photos, photosNeeded, cards, cardsNeeded, state: "READY" });
  return { state: "READY", label: lab.en, labelBn: lab.bn };
}

/** PP-7 — the badge plus who printed last, when, and how many times (> 1 =
 *  reprinted). Shared by the Packing queue and the order page. */
export interface OrderPrintStatus extends OrderPrintSummary {
  printedAt: string | null;
  printedBy: string | null;
  printCount: number;
}

export function orderPrintStatus(
  kits: {
    status: string;
    photoCount: number;
    cardCount: number;
    spec: unknown;
    orphanedAt: Date | string | null;
    printedAt: Date | null;
    printCount: number;
    printedBy: number | null;
  }[],
  nameOf: (userId: number) => string | null
): OrderPrintStatus | null {
  const summary = orderPrintSummary(kits);
  if (!summary) return null;
  const live = kits.filter((k) => !k.orphanedAt);
  const last = live
    .filter((k) => k.printedAt)
    .sort((a, b) => b.printedAt!.getTime() - a.printedAt!.getTime())[0];
  return {
    ...summary,
    printedAt: last?.printedAt?.toISOString() ?? null,
    printedBy: last?.printedBy != null ? nameOf(last.printedBy) : null,
    printCount: Math.max(0, ...live.map((k) => k.printCount)),
  };
}

/** PP-7 — shown (never blocking) when an order is packed before its photos
 *  and cards were printed. */
export const PACKED_UNPRINTED_WARNING =
  "ছবি/কার্ড এখনো প্রিন্ট হয়নি — বক্সে দিয়েছেন তো? / Photos & cards are not marked printed — make sure they are in the box";
