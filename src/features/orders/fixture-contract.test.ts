import { describe, expect, it } from "vitest";
import { sumDecimals } from "@/lib/data/decimal";
import { decodeRef, encodeRef, PAGE_SIZE, type OrderRef } from "./queries";
import { sampleOrderDetail, sampleOrders } from "./sample";

const FILTERS = {
  storeId: "sample-store-a",
  range: { from: "2026-09-01", to: "2026-09-07" },
  search: null,
  cursor: null,
};

describe("orders fixture contract", () => {
  it("keyset pages are newest first by processed time, never overlap, and reach every order", async () => {
    const seen = new Set<string>();
    let cursor: OrderRef | null = null;
    let previous: string | null = null;
    for (let page = 0; page < 50; page += 1) {
      const result = await sampleOrders({ ...FILTERS, cursor });
      for (const order of result.orders) {
        if (!order.processedLocal) throw new Error("Expected processed sample date");
        expect(seen.has(order.key)).toBe(false);
        seen.add(order.key);
        if (previous !== null) expect(order.processedLocal <= previous).toBe(true);
        expect(order.processedLocal.slice(0, 10) >= FILTERS.range.from).toBe(true);
        previous = order.processedLocal;
      }
      expect(result.orders.length).toBeLessThanOrEqual(PAGE_SIZE);
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    expect(seen.size).toBeGreaterThan(PAGE_SIZE);
  });

  it("finds an order by name, with or without the #", async () => {
    const first = (await sampleOrders(FILTERS)).orders.find((order) => order.name?.startsWith("#"));
    expect(first).toBeDefined();
    const name = first?.name ?? "";
    for (const search of [name, name.slice(1)]) {
      const result = await sampleOrders({ ...FILTERS, search });
      expect(result.orders.map((order) => order.key)).toContain(first?.key);
    }
  });

  it("reads order details with amounts that add up exactly, signed as the warehouse signs them", async () => {
    const { orders } = await sampleOrders(FILTERS);
    let discounted = 0;
    let refunded = 0;
    for (const order of orders) {
      if (!order.processedLocal) throw new Error("expected an order with processed date");
      const ref = { processedLocal: order.processedLocal, key: order.key };
      const detail = await sampleOrderDetail(FILTERS.storeId, ref);
      expect(detail?.key).toBe(order.key);
      expect(detail?.netRevenue).toBe(order.netRevenue);
      if (detail?.isValidOrder) {
        // Discounts and refunds are negative, and the count of refunded items is not.
        expect(sumDecimals([detail.grossRevenue, detail.discounts, detail.refunds])).toBe(detail.netRevenue);
        expect(sumDecimals([detail.netRevenue, detail.shipping, detail.taxes])).toBe(detail.totalRevenue);
        expect(detail.refundedItems).toBe(detail.refunds === "0" ? "0" : "1");
        if (detail.discounts !== "0") discounted += 1;
        if (detail.refunds !== "0") refunded += 1;
      }
      expect(await sampleOrderDetail(FILTERS.storeId, { ...ref, processedLocal: "2020-01-01T00:00:00" })).toBeNull();
      expect(await sampleOrderDetail("sample-store-b", ref)).toBeNull();
    }
    expect(discounted).toBeGreaterThan(0);
    expect(refunded).toBeGreaterThan(0);
  });

  it("round-trips the URL reference and ignores anything malformed", () => {
    const ref = { processedLocal: "2026-10-04T13:22:11.123456", key: "store-a-10042/ü" };
    expect(decodeRef(encodeRef(ref))).toEqual(ref);
    for (const bad of [
      undefined,
      "",
      "%%%",
      btoa("[1,2,3]"),
      btoa('["2026-10-04 13:22:11","k"]'),
      btoa('["2026-10-04T13:22:11",2]'),
      btoa('["2026-10-04T13:22:11",""]'),
      "x".repeat(500),
    ]) {
      expect(decodeRef(bad)).toBeNull();
    }
  });
});

it("keeps channel filtering through search and keyset pages", async () => {
  const filters = { ...FILTERS, range: { from: "2026-09-01", to: "2026-09-28" }, channel: "amazon" };
  const first = await sampleOrders(filters);
  expect(first.nextCursor).not.toBeNull();
  const next = await sampleOrders({ ...filters, cursor: first.nextCursor });
  expect([...first.orders, ...next.orders].every((order) => order.channel === "amazon")).toBe(true);
  expect(new Set([...first.orders, ...next.orders].map((row) => row.key)).size).toBe(
    first.orders.length + next.orders.length,
  );
  const match = first.orders[0];
  if (!match?.name) throw new Error("Missing order fixture");
  expect((await sampleOrders({ ...filters, search: match.name })).orders.map((row) => row.key)).toContain(match.key);
  expect((await sampleOrders({ ...filters, channel: "unknown" })).orders).toEqual([]);
});
