// 29 Nov 2026 — who may do the courier steps after packing. Client-safe.
//
// courier.manage (Admin, Manager, Accounts) = everything the Orders page and
// the Courier page offer. courier.ship (Packing / Operations) = the Packing
// queue's courier steps only: send PACKED orders to Steadfast (never a
// CONFIRMED one — packing stays its own step, with its own stock check), sync
// the parcels with the courier, and receive returns (orders.pack). It never
// carries a cost: the send dialog's courier-cost estimate is stripped for it.
export type CourierShipAccess = "full" | "packing";

export function courierShipAccess(permissions: string[]): CourierShipAccess | null {
  if (permissions.includes("courier.manage")) return "full";
  if (permissions.includes("courier.ship")) return "packing";
  return null;
}
