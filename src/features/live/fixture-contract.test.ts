import { expect, it } from "vitest";
import { sampleLiveFamily, sampleLivePacing, sampleLiveMer } from "./sample";
import { SAMPLE_STORES } from "@/lib/sample/stores";
import { formatHourOffset } from "@/lib/format";
it("keeps sample sales, spend, MER and cumulative sales consistent per store", () => {
  const stores = [SAMPLE_STORES[0]];
  const now = new Date("2026-12-11T19:00:00Z");
  expect(sampleLiveFamily(stores, "orders", now)[0]).toMatchObject({
    order_count: 42n,
    order_gross_revenue_after_discounts: "4200",
    order_discounts: "-400",
  });
  expect(sampleLiveFamily(stores, "ads", now)[0]?.ad_spend).toBe("600");
  expect(sampleLiveMer(stores, now)[0]?.provisional_mer).toBe(7);
  expect(sampleLivePacing(stores, 0, now).at(-1)?.cumulative_sales).toBe("4200");
  expect(sampleLivePacing(stores, 7, now)[0]?.basis).toBe("settled_core");
});
it("labels repeated local hours with distinct offsets", () => {
  expect(formatHourOffset("2026-11-01T05:00:00Z", "America/New_York")).toBe("GMT-4");
  expect(formatHourOffset("2026-11-01T06:00:00Z", "America/New_York")).toBe("GMT-5");
});

it("uses store-local dates and real UTC hour keys in sample pacing", () => {
  const rows = sampleLivePacing([SAMPLE_STORES[0]], 0, new Date("2026-11-01T19:00:00Z"));
  expect(rows.at(-1)?.cumulative_order_count).toBe(42n);
  expect(rows.filter((row) => row.local_hour?.includes("T01:00:00"))).toHaveLength(2);
  expect(new Set(rows.map((row) => row.hour_start_at)).size).toBe(rows.length);
  expect(sampleLiveFamily([SAMPLE_STORES[2]], "orders", new Date())).toEqual([]);
});
