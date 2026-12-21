import { assert, expect, it, vi } from "vitest";
import { requestHeaders } from "../helpers/live";
import { contractExample } from "../helpers/managed";
import { setQueryCacheEnabled } from "@/lib/data/query-cache.server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BusinessTable } from "@/features/performance/tables";
import { GET as overviewJson } from "@/features/overview/download-json";
import { GET as overviewCsv } from "@/features/overview/download";
import { GET as businessCsv } from "@/features/performance/download";
import { getStoreComparison } from "@/features/stores/queries";
import { getOverviewReport, getOverview, overviewChanges, type OverviewReport } from "@/features/overview/queries";
import { parseComparisonPlan } from "@/lib/comparison";
import { getBusiness, getPlatforms } from "@/features/performance/queries";
import { businessRatios, platformRatios } from "@/features/performance/measures";
import { overviewTrends } from "@/features/overview/trends";
import { presentOverviewMeasures } from "@/features/overview/measures";
import { overviewSummaryRows } from "@/features/overview/summary-rows";
import { overviewMetrics } from "@/features/overview/metrics";
import { BUSINESS_FIELDS } from "@/features/performance/rows";

vi.unmock("@/lib/request-scope");
const filters = {
  storeId: "acme-store",
  range: { from: "2026-09-01", to: "2026-09-07" },
  channel: null,
  grain: "week",
} as const;
const standard = {
  date: "2026-09-01",
  period_date: "2026-08-31",
  latest_date: "2026-09-01",
  net_revenue: "80",
  order_count: "4",
  ad_spend: "40",
  website_sessions: "10",
  period_net_revenue: "80",
  period_order_count: "4",
  period_ad_spend: "40",
  period_website_sessions: "10",
  total_net_revenue: "80",
  total_order_count: "4",
  total_ad_spend: "40",
  total_website_sessions: "10",
  total_first_revenue: null,
  total_first_orders: null,
  total_repeat_revenue: null,
  total_repeat_orders: null,
  total_gross: "100",
  total_refunds: "-20",
  total_discounts: null,
};
const defaults = { workspace_net_revenue: 3, workspace_cvr: 5 };
function setup() {
  vi.stubEnv("SM_HOSTING", "managed-dev");
  vi.stubEnv("SM_DATA_API_URL", "https://urchin.test/api/app-data/v1");
  vi.stubEnv("SM_DEVELOPER_TOKEN", `smapp_${"e".repeat(43)}`);
  const context = contractExample("context", "developer_token").value;
  const calls: unknown[] = [];
  let enabled: typeof defaults | undefined;
  let broken = false;
  let emptyWorkspace = false;
  function open(revisions?: typeof defaults) {
    enabled = revisions;
    emptyWorkspace = false;
    requestHeaders.current = new Headers({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" });
  }
  const rows = (...rows: object[]) =>
    Response.json({
      contract_version: 1,
      request_id: "r",
      fields: [],
      rows,
      truncated: false,
      receipt: { job: null, query_id: null, bytes_billed: null, cache_hit: null },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/context")) return Response.json({ ...context, workspace_defaults: enabled });
      const body = JSON.parse(String(init.body));
      if (body.name === "store_roster")
        return rows(
          ...["acme-store", "other"].map((sm_store_id) => ({
            sm_store_id,
            store_name: sm_store_id,
            store_url: null,
            store_logo_url: null,
            brand_name: null,
            store_timezone: "UTC",
            store_currency_code: "USD",
          })),
        );
      if (body.name === "store_comparison")
        return rows({
          sm_store_id: "acme-store",
          revenue: "80",
          previous_revenue: "40",
          second_revenue: null,
          orders: "4",
          previous_orders: null,
          second_orders: null,
          spend: "40",
          previous_spend: null,
          second_spend: null,
          latest_date: "2026-09-07",
          previous_latest_date: "2026-08-30",
          second_latest_date: null,
        });
      if (body.name === "store_data_starts") return rows({ sm_store_id: "other", data_start: "2026-08-28" });
      if (body.name === "overview_daily") return rows(standard);
      if (body.name === "performance_business") {
        const row = {
          ...Object.fromEntries(Object.keys(BUSINESS_FIELDS).map((k) => [k, null])),
          revenue: "80",
          orders: "4",
          spend: "40",
        };
        return rows(
          { ...row, is_total: "false", period_date: "2026-08-31" },
          { ...row, is_total: "true", period_date: null },
        );
      }
      if (body.name === "performance_platforms")
        return rows({
          period_date: null,
          is_total: "true",
          combined: "true",
          platform: null,
          spend: "40",
          impressions: "500",
          clicks: "100",
          conversions: "2",
          revenue: "10",
        });
      calls.push(body);
      const key = body.workspace_metric.key;
      if (body.workspace_metric.grain === "store") {
        if (broken) return rows({ sm_store_id: "unlisted", latest_date: "2026-09-03", [key]: "999" });
        return body.workspace_metric.start === filters.range.from
          ? rows(
              { sm_store_id: "acme-store", latest_date: "2026-09-03", [key]: "28" },
              { sm_store_id: "other", latest_date: "2026-09-06", [key]: "30" },
            )
          : rows({ sm_store_id: "other", latest_date: "2026-08-31", [key]: "15" });
      }
      const revenue = key === "workspace_net_revenue";
      if (emptyWorkspace) return rows();
      if (broken && revenue) return rows({ metric_date: "2026-08-31", metric_day: null, [key]: "22" });
      if (body.workspace_metric.start === previous.from)
        return rows(
          { metric_date: null, metric_day: "2026-08-31", [key]: revenue ? "10" : "0.5" },
          { metric_date: "2026-08-31", metric_day: null, [key]: revenue ? "10" : "0.5" },
          { metric_date: null, metric_day: null, [key]: revenue ? "10" : "0.5" },
        );
      // The full total is not the sum of daily values.
      return rows(
        { metric_date: null, metric_day: "2026-09-01", [key]: revenue ? "30.05" : "0.2" },
        { metric_date: null, metric_day: "2026-09-07", [key]: revenue ? "13.25" : null },
        { metric_date: "2026-08-31", metric_day: null, [key]: revenue ? "30.05" : "0.2" },
        { metric_date: "2026-09-07", metric_day: null, [key]: revenue ? "13.25" : null },
        { metric_date: null, metric_day: null, [key]: revenue ? "36.123456789" : "0.125" },
      );
    }),
  );
  return {
    open,
    calls,
    failRevenue: () => {
      broken = true;
    },
    emptyPeriod: () => {
      emptyWorkspace = true;
    },
  };
}

it("switches existing charts, comparisons' inputs and exports with the revision and restores on the next request", async () => {
  setQueryCacheEnabled(true);
  const api = setup();
  api.open();
  expect((await getOverview(filters)).totals?.netRevenue).toBe("80");
  expect(api.calls).toHaveLength(0);
  api.open(defaults);
  const report = await getOverviewReport(filters, [previous, null]);
  const data = report.current;
  expect(report.baselines[0]?.data?.totals).toMatchObject({ netRevenue: "10", commerce_cvr: 0.5 });
  expect(data.latestDate).toBe("2026-09-01");
  expect(data.workspaceLatest?.workspace_net_revenue).toBe("2026-09-07");
  expect(api.calls).toContainEqual(contractExample("query_request", "workspace_revenue").value);
  expect(data.totals).toMatchObject({ netRevenue: "36.123456789", commerce_cvr: 0.125 });
  expect(presentOverviewMeasures(data.totals, "USD")).toMatchObject({
    average: { amount: 20 },
    mer: { amount: 2 },
    commerce_cvr: { amount: 0.125 },
  });
  expect(data.days.map((d) => d.netRevenue)).toEqual(["30.05", "13.25"]);
  expect(overviewSummaryRows(data, filters).map((r) => r.netRevenue)).toEqual(["30.05", "13.25", "36.123456789"]);
  const bindings = overviewMetrics(data.workspace?.revisions);
  expect(bindings.find((m) => m.id === "revenue")?.canonical).toBeUndefined();
  for (const mode of ["daily", "cumulative"] as const) {
    const charts = overviewTrends(data.days, filters.range, mode, "USD");
    const revenue = charts.find((c) => c.key === "revenue");
    expect(revenue?.data.map((d) => d.revenue)).toEqual([30.05, null, null, null, null, null, 13.25]);
    expect(charts.find((c) => c.key === "commerce_cvr")?.data[0]?.commerce_cvr).toBe(0.2);
    expect(charts.find((c) => c.key === "mer")?.data[0]?.mer).toBe(2);
  }
  const business = await getBusiness(filters);
  const total = business.find((row) => row.is_total);
  assert(total);
  expect(total).toMatchObject({ revenue: "36.123456789", commerce_cvr: 0.125 });
  expect(businessRatios(total)).toMatchObject({ mer: 2, average: 20 });
  expect(business.map((row) => row.period_date)).toEqual(["2026-09-07", "2026-08-31", null]);
  const [platform] = await getPlatforms(filters);
  assert(platform);
  expect(platformRatios(platform).cvr).toBe(0.02);
  expect((await getOverview({ ...filters, channel: "online_dtc" })).totals?.netRevenue).toBe("80");
  // Both reports share only reads with the same store, period and revision.
  expect(api.calls).toHaveLength(4);
  api.open({ ...defaults, workspace_net_revenue: 4 });
  await getOverview(filters);
  expect(api.calls).toHaveLength(5);
  expect(api.calls.at(-1)).toMatchObject({ workspace_metric: { key: "workspace_net_revenue", revision: 4 } });
  api.open();
  expect((await getOverview(filters)).totals?.netRevenue).toBe("80");
  expect((await getBusiness(filters)).at(-1)?.revenue).toBe("80");
  expect(api.calls).toHaveLength(5);
});

it("a broken workspace revenue result leaves CVR and unrelated metrics readable without showing standard revenue", async () => {
  const api = setup();
  api.open(defaults);
  api.failRevenue();
  const data = await getOverview(filters);
  expect(data.workspace?.unavailable).toEqual(["workspace_net_revenue"]);
  expect(data.totals).toMatchObject({ netRevenue: null, orders: 4, commerce_cvr: 0.125 });
  expect(data.days[0]?.netRevenue).toBeNull();
  const html = renderToStaticMarkup(
    createElement(BusinessTable, { records: await getBusiness(filters), group: "revenue", filters, currency: "USD" }),
  );
  expect(html).toContain("Custom workspace metric unavailable");
  expect(html).toContain("Could not load the workspace definition for Net revenue.");
  expect(html).toContain("Commerce CVR");
  expect(html).toContain("12.50%");

  expect(presentOverviewMeasures(data.totals, "USD").mer.amount).toBe(2);
});

const previous = { from: "2026-08-25", to: "2026-08-31" };
it("groups the authorized roster once per range and keeps coverage and missing revenue specific to each store", async () => {
  const api = setup();
  api.open(defaults);
  const portfolio = await getStoreComparison(filters.range, [previous, null]);
  expect(api.calls).toHaveLength(2);
  expect(api.calls[0]).toMatchObject({
    workspace_metric: { key: "workspace_net_revenue", grain: "store", stores: ["acme-store", "other"], revision: 3 },
  });
  // Revenue's read found no previous rows for this store, so its summary date no longer stands.
  expect(portfolio[0]?.summary).toMatchObject({
    revenue: "28",
    orders: 4,
    previous_revenue: null,
    latest_date: "2026-09-03",
    previous_latest_date: null,
  });
  // A custom default still reads where each store's history begins, as Overview does.
  expect(portfolio[1]?.dataStart).toBe("2026-08-28");
  expect(portfolio[1]?.summary).toMatchObject({
    revenue: "30",
    orders: null,
    previous_revenue: "15",
    previous_latest_date: "2026-08-31",
  });
  api.failRevenue();
  const invalid = await getStoreComparison(filters.range, [null, null]);
  expect(invalid[0]?.workspace?.unavailable).toEqual(["workspace_net_revenue"]);
  // A failed workspace read leaves revenue unknown but keeps the summary's status date.
  expect(invalid[0]?.summary).toMatchObject({ revenue: null, orders: 4, latest_date: "2026-09-07" });
});

it("exports whole-period values and CVR from the same workspace selection on both reports", async () => {
  const api = setup();
  api.open(defaults);
  for (const handler of [overviewCsv, businessCsv]) {
    const response = await handler(
      new Request("http://127.0.0.1:3000/export?store=acme-store&grain=week&from=2026-09-01&to=2026-09-07"),
    );
    const csv = await response.text();
    expect(response.status, csv).toBe(200);
    expect(csv).toContain("commerce_cvr");
    expect(csv).toContain("36.123456789");
    expect(csv).toContain("0.125");
  }
});

it("identifies the published definition in the Overview JSON download", async () => {
  const api = setup();
  api.open(defaults);
  const response = await overviewJson(
    new Request(
      "http://127.0.0.1:3000/overview/export.json?store=acme-store&grain=week&from=2026-09-01&to=2026-09-07&compare=off&compare2=off",
    ),
  );
  const body = await response.json();
  expect(body.context.workspace.revisions).toEqual(defaults);
  expect(body.context.metrics).toContainEqual(
    expect.objectContaining({ id: "revenue", canonicalMetric: null, source: "Workspace metrics" }),
  );
  expect(body.results.current.totals.netRevenue).toBe("36.123456789");
});

it("treats empty BigQuery GROUPING SETS (0 rows) as an empty period instead of unavailable", async () => {
  const api = setup();
  api.open(defaults);
  api.emptyPeriod();
  const data = await getOverview(filters);
  expect(data.workspace?.unavailable).toEqual([]);
  expect(data.totals).toMatchObject({ netRevenue: null, commerce_cvr: null, orders: 4 });
  const business = await getBusiness(filters);
  expect(business[0]?.workspace?.unavailable).toEqual([]);
  expect(business.find((row) => row.is_total)).toMatchObject({ revenue: null, commerce_cvr: null });
});

it("hides workspace changes before the store's first date and when its history timed out, as standard ones are", () => {
  const plan = parseComparisonPlan({}, filters.range, "2026-09-20");
  const report = {
    current: {
      workspace: { revisions: { workspace_net_revenue: 3 }, unavailable: [] },
      workspaceLatest: { workspace_net_revenue: "2026-09-07" },
    },
    baselines: [{ data: { workspaceLatest: { workspace_net_revenue: "2026-08-31" } } }, null],
    coverage: { latest_date: null, previous_latest_date: null },
  } as unknown as OverviewReport;
  const [changes] = overviewChanges(report, plan, "workspace_net_revenue");
  expect(changes).toEqual({ show: true, issue: null });
  const dataStart = { date: "2026-08-28", label: "Aug 28, 2026" };
  expect(overviewChanges(report, { ...plan, dataStart }, "workspace_net_revenue")[0]).toMatchObject({
    show: false,
    issue: expect.stringContaining("data begins on Aug 28, 2026"),
  });
  expect(overviewChanges(report, { ...plan, historyTimedOut: true }, "workspace_net_revenue")[0]).toMatchObject({
    show: false,
    issue: expect.stringContaining("history took too long"),
  });
});
