"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface VendorRow {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
}

interface ProductRow {
  id: number;
  sku: string;
  name: string;
  vendorId: number | null;
}

const EMPTY = { name: "", phone: "", address: "", notes: "" };

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (res?.ok) return true;
  const data = await res?.json().catch(() => null);
  toast.error(data?.error ?? "Something went wrong — try again");
  return false;
}

export function VendorsClient({
  vendors,
  products,
}: {
  vendors: VendorRow[];
  products: ProductRow[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [assignTo, setAssignTo] = useState<VendorRow | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);

  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
  const unassigned = products.filter((p) => p.vendorId === null);

  function openForm(v: VendorRow | null) {
    setForm(
      v
        ? {
            name: v.name,
            phone: v.phone ?? "",
            address: v.address ?? "",
            notes: v.notes ?? "",
          }
        : EMPTY
    );
    setEditing(v ? v.id : "new");
  }

  async function run(work: () => Promise<boolean>, done: () => void) {
    setSaving(true);
    const ok = await work();
    setSaving(false);
    if (!ok) return;
    done();
    router.refresh();
  }

  function saveVendor() {
    if (!form.name.trim()) return toast.error("Vendor name is required");
    run(
      () =>
        editing === "new"
          ? send("/api/vendors", "POST", form)
          : send(`/api/vendors/${editing}`, "PATCH", form),
      () => {
        toast.success("Vendor saved");
        setEditing(null);
      }
    );
  }

  function remove(v: VendorRow) {
    if (
      !window.confirm(
        `Delete vendor "${v.name}"? Its products will have no vendor. Past purchases are not changed.`
      )
    )
      return;
    run(
      () => send(`/api/vendors/${v.id}`, "DELETE"),
      () => toast.success("Vendor deleted")
    );
  }

  function assign() {
    if (!assignTo || picked.size === 0) return;
    run(
      () =>
        send("/api/vendors/assign", "PUT", {
          productIds: [...picked],
          vendorId: assignTo.id,
        }),
      () => {
        toast.success(`${picked.size} product(s) added to ${assignTo.name}`);
        setAssignTo(null);
      }
    );
  }

  function unassign(p: ProductRow) {
    run(
      () => send("/api/vendors/assign", "PUT", { productIds: [p.id], vendorId: null }),
      () => toast.success(`${p.name} removed from vendor`)
    );
  }

  const q = search.trim().toLowerCase();
  // Products without a vendor first — those are what's usually being assigned.
  const candidates = products
    .filter((p) => p.vendorId !== assignTo?.id)
    .filter((p) => !q || `${p.name} ${p.sku}`.toLowerCase().includes(q))
    .sort((a, b) => Number(a.vendorId !== null) - Number(b.vendorId !== null));

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Vendors</CardTitle>
            <CardDescription>
              Put each product under the vendor you buy it from. The Purchase
              Planner then splits the buying list vendor by vendor.
              {unassigned.length > 0 && ` ${unassigned.length} product(s) have no vendor yet.`}
            </CardDescription>
          </div>
          <Button onClick={() => openForm(null)}>New vendor</Button>
        </CardHeader>
      </Card>

      {vendors.length === 0 && (
        <p className="py-8 text-center text-muted-foreground">No vendors yet.</p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {vendors.map((v) => {
          const mine = products.filter((p) => p.vendorId === v.id);
          return (
            <Card key={v.id} size="sm">
              <CardHeader>
                <CardTitle>
                  {v.name} <Badge variant="outline">{mine.length} products</Badge>
                </CardTitle>
                <CardDescription>
                  {[v.phone, v.address, v.notes].filter(Boolean).join(" · ") ||
                    "No contact details"}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                {mine.length > 0 && (
                  <ul className="divide-y rounded-md border">
                    {mine.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                        <span>
                          {p.name}{" "}
                          <span className="font-mono text-xs text-muted-foreground">{p.sku}</span>
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${p.name} from ${v.name}`}
                          disabled={saving}
                          onClick={() => unassign(p)}
                        >
                          ✕
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setPicked(new Set());
                      setSearch("");
                      setAssignTo(v);
                    }}
                  >
                    + Add products
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => openForm(v)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" disabled={saving} onClick={() => remove(v)}>
                    Delete
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New vendor" : "Edit vendor"}</DialogTitle>
            <DialogDescription>Only the name is required.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="vendor-name">Name</Label>
              <Input id="vendor-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor-phone">Phone</Label>
              <Input id="vendor-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor-address">Address / market</Label>
              <Input id="vendor-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor-notes">Notes</Label>
              <Textarea id="vendor-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveVendor} disabled={saving}>{saving ? "Saving…" : "Save vendor"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={assignTo !== null} onOpenChange={(o) => !o && setAssignTo(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add products to {assignTo?.name}</DialogTitle>
            <DialogDescription>
              A product has one vendor — picking one that is under another vendor moves it here.
            </DialogDescription>
          </DialogHeader>
          <Input
            placeholder="Search name or SKU"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="max-h-[45vh] divide-y overflow-y-auto rounded-md border">
            {candidates.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={picked.has(p.id)}
                  onChange={() =>
                    setPicked((prev) => {
                      const next = new Set(prev);
                      if (!next.delete(p.id)) next.add(p.id);
                      return next;
                    })
                  }
                />
                <span className="flex-1">
                  {p.name} <span className="font-mono text-xs text-muted-foreground">{p.sku}</span>
                </span>
                {p.vendorId !== null && (
                  <Badge variant="outline">{vendorName.get(p.vendorId)}</Badge>
                )}
              </label>
            ))}
            {candidates.length === 0 && (
              <p className="px-3 py-4 text-center text-sm text-muted-foreground">No products found.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignTo(null)}>Cancel</Button>
            <Button onClick={assign} disabled={saving || picked.size === 0}>
              Add {picked.size || ""} product{picked.size === 1 ? "" : "s"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
