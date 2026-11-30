// Package Purchase Planner arithmetic. Pure in-memory — no DB.
// Run: npm run test:purchase-planner
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  explodePackage,
  explodeProduct,
  packageRequirementParts,
  type BomCatalog,
  type BomLine,
  type BomProduct,
} from "../lib/bom";
import {
  mergedGroups,
  planDemand,
  resolveSplit,
  shortageOf,
  type PlannerPackage,
} from "../lib/purchase-planner-calc";

const product = (id: number, components: BomProduct["components"] = []): BomProduct => ({
  id, name: `P${id}`, productType: "SELLABLE", isStockTracked: true,
  stockQty: 0, avgCost: 0, weightKg: null, components,
});
const line = (id: number, over: Partial<BomLine>): BomLine => ({
  id, kind: "PRODUCT", productId: null, childPackageId: null,
  choiceLabel: null, qty: 1, options: [], ...over,
});

// Package 100 = 2 × mug(1, with box 9) + child 101 + 1 teddy (red 2 | pink 3)
const catalog: BomCatalog = {
  products: new Map(
    [product(1, [{ componentId: 9, qty: 1 }]), product(2, [{ componentId: 9, qty: 1 }]), product(3), product(4), product(9)]
      .map((p) => [p.id, p])
  ),
  packages: new Map([
    [100, { id: 100, name: "Probashi", weightKg: null, items: [
      line(1, { productId: 1, qty: 2 }),
      line(2, { kind: "PACKAGE", childPackageId: 101 }),
      line(3, { kind: "CHOICE", choiceLabel: "Teddy", options: [
        { productId: 2, isDefault: true }, { productId: 3, isDefault: false },
      ] }),
    ] }],
    [101, { id: 101, name: "Sweets", weightKg: null, items: [line(4, { productId: 4, qty: 3 })] }],
  ]),
};

function plannerPackage(): PlannerPackage {
  const { fixed, groups } = packageRequirementParts(catalog, 100);
  return {
    id: 100, code: "PKG", name: "Probashi", openOrders: 0, openQty: 0,
    fixed: [...fixed],
    groups: groups.map((g) => ({
      groupId: g.groupId, label: g.label, qty: g.qty,
      options: g.options.map((o) => ({
        productId: o.productId, name: `P${o.productId}`, isDefault: o.isDefault,
        leaves: [...explodeProduct(catalog, o.productId)],
      })),
    })),
  };
}
const packages = new Map([[100, plannerPackage()]]);
const sorted = (m: Map<number, number>) => [...m].sort((a, b) => a[0] - b[0]);

describe("purchase planner", () => {
  test("untouched choices equal the BOM engine's own explosion", () => {
    const need = planDemand(packages, [{ packageId: 100, qty: "10", splits: {} }]);
    assert.deepEqual(sorted(need), sorted(explodePackage(catalog, 100, 10)));
  });

  test("a 6 + 4 split mixes both options, packing materials included", () => {
    const need = planDemand(packages, [{ packageId: 100, qty: "10", splits: { 3: { 3: "4" } } }]);
    // mug 20, red 6, pink 4, sweets 30, boxes = 20 (mugs) + 6 (red has a box)
    assert.deepEqual(sorted(need), [[1, 20], [2, 6], [3, 4], [4, 30], [9, 26]]);
  });

  test("the default takes the rest until it is typed; mismatches are reported", () => {
    const group = mergedGroups(packages.get(100)!)[0];
    assert.equal(resolveSplit(group, { 3: "4" }, 10).unassigned, 0);
    assert.equal(resolveSplit(group, { 2: "3", 3: "4" }, 10).unassigned, 3);
    assert.equal(resolveSplit(group, { 3: "12" }, 10).unassigned, -2);
  });

  test("shortage covers confirmed orders only when asked", () => {
    const p = { isStockTracked: true, stockQty: 12, orderedQty: 5 };
    assert.equal(shortageOf(p, 10, true), 3);
    assert.equal(shortageOf(p, 10, false), 0);
    assert.equal(shortageOf({ ...p, isStockTracked: false }, 10, true), 10);
  });
});
