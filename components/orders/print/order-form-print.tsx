"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { KitPhotoView, PrintKitSpec } from "@/lib/print-kit";
import type { CardSlot, PrintSizes } from "@/lib/print-layouts";
import { Checkbox } from "@/components/ui/checkbox";
import { DEFAULT_PRINT_KIT } from "@/lib/print-kit";
import { KitPanel, type KitAdapter, type PanelCard, type PanelKit } from "./kit-panel";
import { loadCardLibrary } from "./card-picker";
import { uploadWithProgress } from "./upload";

// PHOTO_PRINT.md PP-4 — "C2 · Photos & cards" on the NEW order form. The
// order doesn't exist yet, so photos upload "staged" under this form's token
// and cards are kept here; saving the order sends them as `printKits`.
//
// 20 Dec 2026 (owner) — no longer driven by the products on the order: the
// SE ticks a Photo card and/or a Wishing card for ANY order. That is the
// order's own kit, sent as `printAddon`, with the key ORDER_KIT_KEY.

/** Same value as lib/print-kits ORDER_KIT_KEY (that file is server-only). */
const ORDER_KIT_KEY = "ORDER#1";

/** What the SE picked — the body's `printAddon`. */
export interface PrintAddonPayload {
  photos: boolean;
  cards: CardSlot[];
}

interface PreviewKit {
  sourceKey: string;
  /** The kit-carrying product, or (packageId) a package's own kit. */
  productId: number | null;
  packageId: number | null;
  label: string;
  spec: PrintKitSpec;
}

interface Content {
  photos: KitPhotoView[];
  cards: PanelCard[];
}

export interface PrintKitsPayload {
  sourceKey: string;
  photos: { id: number; slot: string; position: number; crop: { cx: number; cy: number; zoom: number } }[];
  cards: { slot: string; choice: PanelCard["choice"] }[];
}

function newToken(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

const hasContent = (c?: Content) => !!c && (c.photos.length > 0 || c.cards.length > 0);

export function OrderFormPrint({
  sizes,
  onChange,
}: {
  sizes: PrintSizes;
  /** The payload for POST /api/orders (cards and photos, plus what was
   *  ticked) + whether uploads are still running. */
  onChange: (payload: PrintKitsPayload[], addon: PrintAddonPayload | null, uploading: boolean) => void;
}) {
  const [token] = useState(newToken);
  const [wantPhotos, setWantPhotos] = useState(false);
  const [wantCards, setWantCards] = useState<CardSlot[]>([]);
  const [content, setContent] = useState<Record<string, Content>>({});
  const [uploading, setUploading] = useState(0);
  const [tab, setTab] = useState(0);
  const prevKits = useRef<PreviewKit[]>([]);

  // The order's own kit — only when something is ticked.
  const kits: PreviewKit[] = useMemo(() => {
    if (!wantPhotos && wantCards.length === 0) return [];
    const parts = [wantPhotos ? "Photo card" : null, wantCards.length ? "Wishing card" : null].filter(Boolean);
    return [
      {
        sourceKey: ORDER_KIT_KEY,
        productId: null,
        packageId: null,
        label: parts.join(" + "),
        spec: {
          photos: wantPhotos ? DEFAULT_PRINT_KIT.photos : { PHOTO_L: 0, PHOTO_S: 0 },
          cards: (["CARD_1", "CARD_2"] as CardSlot[]).filter((c) => wantCards.includes(c)),
        },
      },
    ];
  }, [wantPhotos, wantCards]);
  const addon: PrintAddonPayload | null = kits.length ? { photos: wantPhotos, cards: kits[0].spec.cards } : null;

  // A part with content can't be turned off — remove its photos/card first.
  const own = content[ORDER_KIT_KEY];
  function togglePhotos(on: boolean) {
    if (!on && (own?.photos.length ?? 0) > 0) {
      toast.error("আগে ছবিগুলো মুছুন / Remove the photos first");
      return;
    }
    setWantPhotos(on);
  }
  function toggleCard(slot: CardSlot, on: boolean) {
    if (!on && own?.cards.some((c) => c.slot === slot)) {
      toast.error("আগে কার্ডটা মুছুন / Clear that card first");
      return;
    }
    setWantCards((cur) => (on ? [...new Set([...cur, slot])] : cur.filter((c) => c !== slot)));
  }

  // A kit that disappeared (line changed) hands its photos/cards to a new kit
  // of the same product; with none, its staged photos are discarded.
  useEffect(() => {
    const before = prevKits.current;
    prevKits.current = kits;
    const keys = new Set(kits.map((k) => k.sourceKey));
    const gone = before.filter((k) => !keys.has(k.sourceKey));
    if (gone.length === 0) return;
    setContent((c) => {
      const next = { ...c };
      const claimed = new Set<string>();
      for (const g of gone) {
        const had = next[g.sourceKey];
        delete next[g.sourceKey];
        if (!hasContent(had)) continue;
        const heir = kits.find(
          (k) =>
            k.productId === g.productId &&
            k.packageId === g.packageId &&
            !claimed.has(k.sourceKey) &&
            !hasContent(next[k.sourceKey])
        );
        if (heir) {
          claimed.add(heir.sourceKey);
          next[heir.sourceKey] = had!;
        } else {
          for (const p of had!.photos) void fetch(`/api/print/staged-photos/${p.id}`, { method: "DELETE" });
          toast.warning("একটা কিট বাদ পড়েছে — তার ছবিগুলো মুছে ফেলা হলো / A kit was removed — its photos were discarded");
        }
      }
      return next;
    });
  }, [kits]);

  // Report the payload upward.
  useEffect(() => {
    const payload: PrintKitsPayload[] = kits
      .filter((k) => hasContent(content[k.sourceKey]))
      .map((k) => ({
        sourceKey: k.sourceKey,
        photos: content[k.sourceKey].photos.map((p) => ({ id: p.id, slot: p.slot, position: p.position, crop: p.crop })),
        cards: content[k.sourceKey].cards.map((c) => ({ slot: c.slot, choice: c.choice })),
      }));
    onChange(payload, addon, uploading > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kits, content, uploading]);

  const picker = (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md border p-3 text-sm">
      <label className="flex items-center gap-2">
        <Checkbox checked={wantPhotos} onCheckedChange={(v) => togglePhotos(v === true)} />
        ফটো কার্ড / Photo card
        <span className="text-xs text-muted-foreground">
          (up to {DEFAULT_PRINT_KIT.photos.PHOTO_L} big + {DEFAULT_PRINT_KIT.photos.PHOTO_S} small photos)
        </span>
      </label>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={wantCards.includes("CARD_1")}
          onCheckedChange={(v) => toggleCard("CARD_1", v === true)}
        />
        উইশিং কার্ড (বড়) / Wishing card — big
      </label>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={wantCards.includes("CARD_2")}
          onCheckedChange={(v) => toggleCard("CARD_2", v === true)}
        />
        উইশিং কার্ড (ছোট) / Wishing card — small
      </label>
    </div>
  );

  const update = (key: string, fn: (c: Content) => Content) =>
    setContent((all) => ({ ...all, [key]: fn(all[key] ?? { photos: [], cards: [] }) }));

  const adapter: KitAdapter = {
    async upload(kit, file, name, target, onProgress) {
      setUploading((n) => n + 1);
      try {
        const form = new FormData();
        form.append("file", file, name);
        form.append("token", token);
        const photo = await uploadWithProgress<KitPhotoView>("/api/print/staged-photos", form, onProgress);
        update(kit.key, (c) => {
          const replaced = c.photos.find((p) => p.slot === target.slot && p.position === target.position);
          if (replaced) void fetch(`/api/print/staged-photos/${replaced.id}`, { method: "DELETE" });
          return {
            ...c,
            photos: [...c.photos.filter((p) => p !== replaced), { ...photo, slot: target.slot, position: target.position }],
          };
        });
      } finally {
        setUploading((n) => n - 1);
      }
    },
    async move(kit, from, to) {
      update(kit.key, (c) => ({
        ...c,
        photos: c.photos.map((p) =>
          p.slot === from.slot && p.position === from.position
            ? { ...p, ...to }
            : p.slot === to.slot && p.position === to.position
              ? { ...p, ...from }
              : p
        ),
      }));
    },
    async crop(kit, photo, crop) {
      update(kit.key, (c) => ({ ...c, photos: c.photos.map((p) => (p.id === photo.id ? { ...p, crop } : p)) }));
    },
    async remove(kit, photo) {
      await fetch(`/api/print/staged-photos/${photo.id}`, { method: "DELETE" });
      update(kit.key, (c) => ({ ...c, photos: c.photos.filter((p) => p.id !== photo.id) }));
    },
    async setCard(kit, slot, choice, previewUrl) {
      const lib = await loadCardLibrary();
      const design = lib.designs.find((d) => d.id === choice.designId);
      const message = lib.messages.find((m) => m.id === choice.messageId);
      // Own copy of the preview image — the picker frees its URLs.
      let renderUrl: string | null = null;
      if (previewUrl) renderUrl = URL.createObjectURL(await (await fetch(previewUrl)).blob());
      const card: PanelCard = {
        slot,
        designName: design?.name ?? "",
        text: message?.text ?? choice.text ?? "",
        renderUrl,
        choice,
      };
      update(kit.key, (c) => ({ ...c, cards: [...c.cards.filter((x) => x.slot !== slot), card] }));
    },
    async clearCard(kit, slot) {
      update(kit.key, (c) => ({ ...c, cards: c.cards.filter((x) => x.slot !== slot) }));
    },
  };

  if (kits.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>C2 · ছবি ও কার্ড / Photos &amp; cards (optional)</CardTitle>
          <CardDescription>
            কাস্টমার চাইলে টিক দিন — শুধু ফটো কার্ড, শুধু উইশিং কার্ড, বা দুটোই / Tick what the customer
            wants: only a Photo card, only a Wishing card, or both.
          </CardDescription>
        </CardHeader>
        <CardContent>{picker}</CardContent>
      </Card>
    );
  }

  const current = kits[Math.min(tab, kits.length - 1)];
  const panel: PanelKit = {
    key: current.sourceKey,
    label: current.label,
    spec: current.spec,
    photos: content[current.sourceKey]?.photos ?? [],
    cards: content[current.sourceKey]?.cards ?? [],
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>C2 · ছবি ও কার্ড / Photos &amp; cards (optional)</CardTitle>
        <CardDescription>
          ছবি পরে দিলেও অর্ডার সেভ করা যাবে — অর্ডার পেজে বাকি ছবি দিন / The order can be saved with
          photos missing — add the rest on the order page later.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {picker}
        {kits.length > 1 && (
          <div className="flex gap-1 overflow-x-auto border-b">
            {kits.map((k, i) => {
              const c = content[k.sourceKey];
              const n = c?.photos.length ?? 0;
              const need = k.spec.photos.PHOTO_L + k.spec.photos.PHOTO_S;
              return (
                <button
                  key={k.sourceKey}
                  type="button"
                  onClick={() => setTab(i)}
                  className={`-mb-px whitespace-nowrap border-b-2 px-3 py-1.5 text-xs font-medium ${
                    i === tab ? "border-primary text-primary" : "border-transparent text-muted-foreground"
                  }`}
                >
                  Kit {i + 1} · {n}/{need}
                </button>
              );
            })}
          </div>
        )}
        <KitPanel kit={panel} sizes={sizes} canEdit adapter={adapter} key={current.sourceKey} />
      </CardContent>
    </Card>
  );
}
