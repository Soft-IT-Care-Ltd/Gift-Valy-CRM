"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { money } from "@/lib/format";
import { HAND_DELIVERY_LABEL, HAND_DELIVERY_LABEL_BN } from "@/lib/courier-constants";

export interface HandDeliveryTarget {
  id: number;
  orderNo: string;
  recipientName: string;
  /** COD to collect, when known (Packed tab). */
  codAmount: number | null;
}

// 9 Dec 2026 — "Hand Delivered": PACKED → DELIVERED without a courier.
export function HandDeliveryDialog({
  target,
  onClose,
  onDone,
}: {
  target: HandDeliveryTarget | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [deliveredBy, setDeliveredBy] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (!target) return;
    setSaving(true);
    const res = await fetch(`/api/orders/${target.id}/hand-delivery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deliveredBy: deliveredBy || null, note: note || null }),
    });
    setSaving(false);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(data?.error ?? "Failed to mark hand delivered");
      return;
    }
    toast.success(`${target.orderNo} — ${HAND_DELIVERY_LABEL}`);
    setDeliveredBy("");
    setNote("");
    onDone();
    onClose();
  }

  return (
    <Dialog open={target != null} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {HAND_DELIVERY_LABEL} — {target?.orderNo}
          </DialogTitle>
          <DialogDescription>
            {HAND_DELIVERY_LABEL_BN}। কুরিয়ার ছাড়া আমাদের লোক সরাসরি {target?.recipientName}-কে দিয়ে এসেছে — অর্ডার
            Delivered হবে।
            {target?.codAmount ? ` হাতে নেওয়ার টাকা (COD): ${money(target.codAmount)} — COD Reconciliation-এ জমা হিসেবে মার্ক করুন।` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label className="text-xs">Delivered by (optional)</Label>
            <Input placeholder="e.g. Rakib (office)" value={deliveredBy} onChange={(e) => setDeliveredBy(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label className="text-xs">Note (optional)</Label>
            <Input placeholder="e.g. Received by the recipient's brother" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Saving…" : "Mark delivered"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
