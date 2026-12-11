import { expect, it, vi } from "vitest";
import { goLive, rowsResponse, withStores } from "../../../tests/helpers/live";
import { findStoreScopeGaps } from "../../../scripts/lib/store-scope";
import { readFileSync } from "node:fs";
const statusFields = ["smcid", "state", "publication_version", "configuration_revision"].map((name) => ({
  name,
  type: "STRING",
}));
it("binds the canonical reader to a bounded roster, preserves input as parameters, and fences cached reads", async () => {
  const fake = await goLive({
    submit: withStores(
      (call) => {
        const query = (call.body as { query: string }).query;
        if (query.includes("STRING_AGG(DISTINCT publication_version"))
          return rowsResponse(statusFields, [
            { smcid: "store-1", state: "enabled", publication_version: "v1", configuration_revision: "r1" },
          ]);
        return rowsResponse([], []);
      },
      ["store-1", "store-2"],
    ),
  });
  const { getLiveFamily, getLivePacing, getLiveMer } = await import("./queries");
  for (const family of ["orders", "sessions", "ads"] as const) await getLiveFamily("store-1", family, ["online_dtc"]);
  await getLivePacing("store-1", ["online_dtc"], 7);
  await getLiveMer("store-1", ["online_dtc"]);
  const reads = fake.submitted().filter((body) => body.query.includes("@store_ids"));
  expect(reads.length).toBeGreaterThanOrEqual(6);
  for (const body of reads) {
    expect(body.query).not.toContain("store-1");
    expect(body.queryParameters).toContainEqual({
      name: "store_ids",
      parameterType: { type: "STRING" },
      parameterValue: { value: '["store-1"]' },
    });
    expect(body.query).not.toContain("${");
  }
  const historical = reads.find((body) => body.query.includes("obt_orders"));
  expect(historical?.query).toContain("sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids))");
  expect(historical?.query).toContain("orders.sm_store_id");
  const sales = reads.find(
    (body) =>
      body.query.includes("reader_missing") === false && body.query.includes("order_gross_revenue_after_discounts"),
  );
  expect(
    sales?.queryParameters.some(
      (param) => param.name === "live_revision" && param.parameterValue.value?.includes("r1"),
    ),
  ).toBe(true);
});
it("rejects portfolio reads and other stores in a fixed-store deployment before querying", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  vi.stubEnv("APP_STORE_ID", "allowed");
  const { getLiveFamily, getLivePacing, getLiveMer } = await import("./queries");
  const { queryLiveFamily, queryLivePacing, queryLiveMer } = await import("./bigquery");
  for (const id of [null, "other"]) {
    await expect(getLiveFamily(id, "orders", [])).rejects.toThrow("This store is not available");
    await expect(queryLiveFamily(id, "orders", [])).rejects.toThrow("This store is not available");
    await expect(getLivePacing(id, [], 7)).rejects.toThrow("This store is not available");
    await expect(queryLivePacing(id, [], 7)).rejects.toThrow("This store is not available");
    await expect(getLiveMer(id, [])).rejects.toThrow("This store is not available");
    await expect(queryLiveMer(id, [])).rejects.toThrow("This store is not available");
  }
  expect(fake.calls).toHaveLength(0);
});
it("requires each Live and Core source to keep its own store predicate", () => {
  const path = "src/features/live/bigquery.ts";
  const text = readFileSync(path, "utf8");
  expect(findStoreScopeGaps([{ path, text }])).toEqual([]);
  for (const match of text.matchAll(/\b(?:smcid|sm_store_id) IN UNNEST\(JSON_VALUE_ARRAY\(@store_ids\)\)/g)) {
    expect(
      findStoreScopeGaps([
        { path, text: text.slice(0, match.index) + "TRUE" + text.slice(match.index + match[0].length) },
      ]).length,
    ).toBeGreaterThan(0);
  }
});
