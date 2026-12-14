// Customer list import — sheet / courier parsing and order↔parcel linking.
// All numbers and names here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  consignmentFrom,
  courierStatus,
  linkOrders,
  money,
  parseCourierExport,
  parseOrderSheet,
  sheetDate,
  sheetStatus,
} from "../lib/customer-import-parse";
import type { SheetData } from "../lib/xlsx-read";

const HEAD = [
  "Date", "Order Method", "Customer Name", "Reciever's Contact", "Address", "Product Name",
  "Product Price", "Product Quantity", "Order Status", "Advance", "COD Amount", "Comment",
  "Delivery ID", "Executive Name", "Customer's Contact ", "Submit Date", "Occasion",
  "Delivery Status",
];

function row(o: Partial<Record<string, string | number>>): (string | number | null)[] {
  return HEAD.map((h) => o[h.trim()] ?? null);
}

test("sheet dates: ISO, US slashes, serial, junk", () => {
  assert.equal(sheetDate("2025-03-21"), "2025-03-21");
  assert.equal(sheetDate("12/22/2025"), "2025-12-22");
  assert.equal(sheetDate(45000), "2023-03-15");
  assert.equal(sheetDate("]"), null);
  assert.equal(sheetDate("2/30/2025"), null);
});

test("money and consignment ids", () => {
  assert.equal(money("৳ ৬,০০০"), 6000);
  assert.equal(money("cash on"), 0);
  assert.equal(money(2450.5), 2450.5);
  assert.equal(consignmentFrom(20888029), "20888029");
  assert.equal(consignmentFrom("ID: 20888029 (re-sent)"), "20888029");
  assert.equal(consignmentFrom("SFR251212ABC"), null);
});

test("sheet status words", () => {
  assert.equal(sheetStatus("Confirmed", "", ""), "CONFIRMED");
  assert.equal(sheetStatus("Confirmed", "Return Received", ""), "RETURNED");
  assert.equal(sheetStatus("Confirmed", "", "ক্যান্সেল"), "CANCELLED");
  assert.equal(sheetStatus("Reminder", "", ""), "LEAD");
  assert.equal(sheetStatus("Confirmed & Delay", "Stock Out", ""), "CANCELLED");
  assert.equal(courierStatus("Partially Delivered"), "PARTLY_DELIVERED");
  assert.equal(courierStatus("Delivered"), "DELIVERED");
  assert.equal(courierStatus("No Defined"), null);
});

test("order sheet: tabs, header row, number sides, duplicates", () => {
  const manual: SheetData = {
    name: "Manual Lead",
    rows: [
      HEAD,
      row({
        Date: "2024-02-10", "Customer Name": "Rahim", "Reciever's Contact": "1711000001",
        "Product Name": "Cake", "Product Price": 2500, "Order Status": "Confirmed",
        "Delivery ID": 20000001, "Customer's Contact": "+966 50 000 0001",
      }),
      // Numbers in the wrong columns: still the foreign one is the client.
      row({
        Date: "2024-03-01", "Customer Name": "Rahim", "Reciever's Contact": "966500000001",
        "Product Name": "Flowers", "Product Price": "1,200", "Order Status": "Confirmed",
        "Customer's Contact": "01711000002",
      }),
      // Local buyer (two BD numbers).
      row({
        Date: "2025-05-05", "Customer Name": "Karim", "Reciever's Contact": "01811000003",
        "Product Name": "Saree", "Product Price": 3000, "Order Status": "Confirmed",
        "Customer's Contact": "01911000004",
      }),
      // Only the recipient's BD number: the buyer is unknown — skipped.
      row({
        Date: "2025-05-05", "Customer Name": "Nila", "Reciever's Contact": "01811000009",
        "Product Name": "Cake", "Product Price": 900, "Order Status": "Confirmed",
      }),
      // No number at all.
      row({ Date: "2025-05-06", "Customer Name": "Facebook name", "Product Name": "Cake" }),
      row({}),
    ],
  };
  // A formula view repeating the first order + a tab with the header on row 2.
  const lead2026: SheetData = {
    name: "Lead 2026",
    rows: [
      ["October 2026"],
      HEAD,
      row({
        Date: "2024-02-10", "Customer Name": "Rahim", "Reciever's Contact": "01711000001",
        "Product Name": "Cake", "Product Price": 2500, "Order Status": "Confirmed",
        "Delivery ID": "20000001", "Customer's Contact": "966500000001",
      }),
      row({
        Date: "2026-04-02", "Customer Name": "Sara", "Reciever's Contact": "01611000005",
        "Product Name": "Gift box", "Product Price": 4000, "Order Status": "Reminder",
        "Customer's Contact": "+971 50 000 0006",
      }),
    ],
  };
  const noPhones: SheetData = { name: "Panjabi and Saree", rows: [["Size", "Color"], ["M", "Red"]] };

  const { orders, tabs } = parseOrderSheet([manual, lead2026, noPhones]);
  assert.equal(orders.length, 4);
  assert.deepEqual(
    tabs.map((t) => [t.tab, t.used, t.orders, t.duplicates, t.noNumber, t.recipientOnly]),
    [
      ["Manual Lead", true, 3, 0, 1, 1],
      ["Lead 2026", true, 1, 1, 0, 0],
      ["Panjabi and Saree", false, 0, 0, 0, 0],
    ]
  );
  const [a, b, c, d] = orders;
  assert.equal(a.client.e164, "+966500000001");
  assert.equal(a.recipient?.e164, "+8801711000001");
  assert.equal(a.consignment, "20000001");
  assert.equal(b.client.e164, "+966500000001");
  assert.equal(b.recipient?.e164, "+8801711000002");
  assert.equal(b.amount, 1200);
  assert.equal(c.local, true);
  assert.equal(c.client.e164, "+8801911000004");
  assert.equal(c.recipient?.e164, "+8801811000003");
  assert.equal(d.client.country, "UAE");
  assert.equal(d.status, "LEAD");
});

test("courier export", () => {
  const sheet: SheetData = {
    name: "Worksheet",
    rows: [
      ["Created At", "Order ID", "Invoice", "Recipient Name", "Recipient Phone", "Delivery Status", "Delivery Time", "COD Amount"],
      ["2024-02-10 05:30:00 pm", 20000001, "null", "Mina", "1711000001", "Delivered", "2024-02-11 01:00:00 pm", 0],
      ["2024-02-10 05:30:00 pm", 20000001, null, "Mina", "1711000001", "Delivered", null, 0],
      [null, null, null, null, null, null, null, null],
      ["2024-03-01", "x", null, "Joy", "01711000002", "Cancelled", null, 500],
    ],
  };
  const res = parseCourierExport([sheet]);
  assert.ok(res);
  assert.equal(res.rows.length, 1);
  assert.equal(res.skipped, 1);
  assert.equal(res.rows[0].recipientPhoneBd, "+8801711000001");
  assert.equal(res.rows[0].invoice, null);
  assert.equal(res.rows[0].createdOn?.toISOString(), "2024-02-10T11:30:00.000Z");
  assert.equal(parseCourierExport([{ name: "x", rows: [["a", "b"]] }]), null);
});

test("linking: by id first, then by number within the date window", () => {
  const t = (d: string) => Date.parse(`${d}T12:00:00+06:00`);
  const parcels = [
    { id: "1", phone: "+8801711000001", created: t("2024-02-10"), status: "Delivered" },
    { id: "2", phone: "+8801711000002", created: t("2024-03-02"), status: "Cancelled" },
    { id: "3", phone: "+8801711000002", created: t("2024-06-01"), status: "Delivered" },
    { id: "4", phone: "+8801711000009", created: t("2024-03-02"), status: "No Defined" },
  ];
  const res = linkOrders(
    [
      { orderDate: "2024-02-10", recipientPhoneBd: "+8801711000001", sheetConsignment: "1", sheetDerivedStatus: "CONFIRMED" },
      { orderDate: "2024-03-01", recipientPhoneBd: "+8801711000002", sheetConsignment: null, sheetDerivedStatus: "RETURNED" },
      // Too far from parcel 3 (3 months) — stays unlinked.
      { orderDate: "2024-03-05", recipientPhoneBd: "+8801711000002", sheetConsignment: null, sheetDerivedStatus: "CONFIRMED" },
      { orderDate: "2024-03-01", recipientPhoneBd: "+8801711000009", sheetConsignment: null, sheetDerivedStatus: "LEAD" },
      // The same parcel id twice: only the first order gets it.
      { orderDate: "2024-02-10", recipientPhoneBd: "+8801711000001", sheetConsignment: "1", sheetDerivedStatus: "CONFIRMED" },
    ],
    parcels
  );
  assert.deepEqual(
    res.map((r) => [r.consignmentId, r.status, r.how]),
    [
      ["1", "DELIVERED", "id"],
      ["2", "RETURNED", "phone"],
      [null, "CONFIRMED", null],
      ["4", "CONFIRMED", "phone"],
      [null, "CONFIRMED", null],
    ]
  );
});
