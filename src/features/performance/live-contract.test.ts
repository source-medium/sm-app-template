import { expect, it, vi } from "vitest";
import { parseCsv } from "../../../scripts/lib/reconciliation";
import { goLive, rowsResponse, withStores } from "../../../tests/helpers/live";
import { AD_PLATFORM_SQL } from "@/lib/data/channel-sql";
import { BUSINESS_FIELDS, PLATFORM_FIELDS } from "./rows";
import type { PerformanceFilters } from "./queries";

const businessFields = [
  { name: "period_date", type: "DATE" },
  { name: "is_total", type: "BOOLEAN" },
  ...Object.keys(BUSINESS_FIELDS).map((name) => ({
    name,
    type:
      name === "sessions"
        ? "INTEGER"
        : ["orders", "first_orders", "repeat_orders"].includes(name)
          ? "FLOAT"
          : "NUMERIC",
  })),
];
const platformFields = [
  { name: "period_date", type: "DATE" },
  { name: "is_total", type: "BOOLEAN" },
  { name: "combined", type: "BOOLEAN" },
  { name: "platform", type: "STRING" },
  ...Object.keys(PLATFORM_FIELDS).map((name) => ({
    name,
    type: ["clicks", "impressions"].includes(name) ? "INTEGER" : name.endsWith("spend") ? "NUMERIC" : "FLOAT",
  })),
];
const filters: PerformanceFilters = {
  storeId: "store' --",
  range: { from: "2026-09-02", to: "2026-10-04" },
  channel: JSON.stringify(["online_dtc' --", "marketplace"]),
  grain: "week",
};
it.each(["business", "platforms"] as const)(
  "scopes %s, aggregates before returning totals and keeps wire precision",
  async (kind) => {
    const fields = kind === "business" ? businessFields : platformFields;
    const fake = await goLive({
      submit: () =>
        rowsResponse(fields, [
          {
            period_date: null,
            is_total: "true",
            combined: "true",
            platform: null,
            revenue: kind === "business" ? "9007199254740993.123456789" : "123.45",
            spend: "20.123456789",
            orders: "1.5",
            clicks: "9007199254740993",
            sessions: "9007199254740993",
            conversions: "2.5",
          },
        ]),
    });
    const { getBusiness, getPlatforms } = await import("./queries");
    const rows = await (kind === "business" ? getBusiness(filters) : getPlatforms(filters));
    expect(rows[0]?.spend).toBe("20.123456789");
    expect(rows[0]?.is_total).toBe(true);
    const body = fake.calls.find((call) => call.kind === "submit")?.body as {
      query: string;
      queryParameters: unknown[];
    };
    expect(body.query).toContain("sm_store_id = @store_id AND date BETWEEN @start_date AND @end_date");
    expect(body.query).toContain("(@channel = '' OR IFNULL(sm_channel, '(none)') = @channel)");
    expect(body.query).toContain("DATE_TRUNC(date, WEEK(MONDAY))");
    expect(body.query).toContain("GROUP BY GROUPING SETS");
    expect(body.query).not.toContain("LIMIT");
    expect(body.query).toContain("UNNEST(IFNULL(JSON_VALUE_ARRAY(@channel), ARRAY<STRING>[]))");
    expect(body.query).not.toContain(filters.storeId);
    expect(body.query).not.toContain(filters.channel);
    if (kind === "business") {
      expect(body.query).toContain(
        "IF(sm_channel in ('online_dtc', 'amazon', 'retail', 'wholesale', 'tiktok_shop', 'walmart.com', 'target.com', 'ebay', 'etsy', 'shopify_marketplace_connect_unknown_marketplace'), order_count, 0) AS orders",
      );
      expect(body.query).toContain("ad_spend AS spend");
      expect(body.query).toContain("website_sessions AS sessions");
    }
    expect(body.queryParameters).toContainEqual({
      name: "channel",
      parameterType: { type: "STRING" },
      parameterValue: { value: filters.channel },
    });
    expect(body.queryParameters).toContainEqual({
      name: "store_id",
      parameterType: { type: "STRING" },
      parameterValue: { value: filters.storeId },
    });
    if (kind === "platforms") {
      expect(body.query).toContain(`${AD_PLATFORM_SQL} AS platform`);
      expect(body.query).toContain(
        "IF(ad_impressions IS NOT NULL OR ad_clicks IS NOT NULL, ad_spend, NULL) AS delivered_spend",
      );
    }
  },
);
it.each(
  [
    { grain: "day" as const, business: 34, platforms: 884 },
    { grain: "week" as const, business: 6, platforms: 156 },
    { grain: "month" as const, business: 3, platforms: 78 },
  ].flatMap(({ grain, business, platforms }) => [
    { grain, kind: "business" as const, limit: business },
    { grain, kind: "platforms" as const, limit: platforms },
  ]),
)("bounds $kind to $limit rows for the selected $grain periods and totals", async ({ grain, kind, limit }) => {
  let count = limit;
  let nextPage = false;
  const fake = await goLive({
    submit: () =>
      rowsResponse(
        kind === "business" ? businessFields : platformFields,
        Array.from({ length: count }, () => ({ period_date: null, is_total: "true", combined: "true" })),
        nextPage ? { pageToken: "more" } : {},
      ),
  });
  const { getBusiness, getPlatforms } = await import("./queries");
  const load = kind === "business" ? getBusiness : getPlatforms;
  expect(await load({ ...filters, grain })).toHaveLength(limit);
  expect(fake.calls.find((call) => call.kind === "submit")?.body).toMatchObject({ maxResults: limit });
  count = limit + 1;
  await expect(load({ ...filters, grain })).rejects.toMatchObject({ kind: "result_too_large" });
  count = limit;
  nextPage = true;
  await expect(load({ ...filters, grain })).rejects.toMatchObject({ kind: "result_too_large" });
});

it("rejects a truncated channel roster", async () => {
  await goLive({
    submit: () =>
      rowsResponse(
        [{ name: "channel", type: "STRING" }],
        Array.from({ length: 51 }, (_, i) => ({ channel: `channel-${i}` })),
        { pageToken: "more" },
      ),
  });
  const { getPerformanceChannels } = await import("./queries");
  await expect(getPerformanceChannels(filters)).rejects.toMatchObject({ kind: "result_too_large" });
});
it("denies a different store before every live or dispatch loader can query", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  vi.stubEnv("APP_STORE_ID", "allowed");
  const { getBusiness, getPlatforms, getPerformanceChannels } = await import("./queries");
  const { queryBusiness, queryPlatforms, queryPerformanceChannels } = await import("./bigquery");
  for (const loader of [
    getBusiness,
    getPlatforms,
    getPerformanceChannels,
    queryBusiness,
    queryPlatforms,
    queryPerformanceChannels,
  ])
    await expect(loader(filters)).rejects.toThrow("This store is not available");
  expect(fake.calls).toHaveLength(0);
});
it("queries a store/date-scoped roster from both sources without the active channel narrowing it", async () => {
  const fake = await goLive({
    submit: () => rowsResponse([{ name: "channel", type: "STRING" }], [{ channel: "online_dtc" }]),
  });
  const { getPerformanceChannels } = await import("./queries");
  expect(await getPerformanceChannels(filters)).toEqual(["online_dtc"]);
  const body = fake.calls.find((call) => call.kind === "submit")?.body as { query: string };
  expect(body.query.match(/sm_store_id = @store_id/g)).toHaveLength(2);
  expect(body.query).not.toContain("@channel");
});
it.each([
  {
    view: "business",
    ratios: {
      mer: "5",
      new_customer_mer: "3",
      customer_acquisition_cost: "20",
      new_customer_fraction_of_orders: "0.5",
      net_revenue_per_order: "50",
      repeat_revenue_per_order: "",
    },
  },
  // 20 of the 24 spent came with impressions or clicks, and 4 of the 6 conversions.
  { view: "platforms", ratios: { cpc: "2", cpm: "20", platform_cvr_fraction: "0.4", platform_cpo: "4" } },
])("exports the $view ratios the page shows beside their measures", async ({ view, ratios }) => {
  await goLive({
    submit: withStores(() => {
      const metrics = {
        combined: "true",
        revenue: "120",
        spend: "24",
        orders: "2.4",
        first_revenue: "72",
        first_orders: "1.2",
        repeat_orders: "1.2",
        delivered_spend: "20",
        impressions: "1000",
        clicks: "10",
        conversions: "6",
        delivered_conversions: "4",
      };
      return rowsResponse(view === "business" ? businessFields : platformFields, [
        { ...metrics, period_date: "2026-09-01", is_total: "false" },
        { ...metrics, period_date: null, is_total: "true" },
      ]);
    }, ["store-1"]),
  });
  const { GET } = await import("./download");
  const query = `store=store-1&from=2026-09-01&to=2026-09-02&view=${view}&grain=day`;
  const exported = parseCsv(await (await GET(new Request(`https://example.test/performance/export?${query}`))).text());
  const row = exported.find((entry) => entry.row_type === "total");
  expect(row).toMatchObject({ row_type: "total", spend: "24", ...ratios });
});
