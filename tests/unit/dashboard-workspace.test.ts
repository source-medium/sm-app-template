import { assert, expect, it, vi } from "vitest";
import { requestHeaders } from "../helpers/live";
import { examples } from "../helpers/managed";
import { setQueryCacheEnabled } from "@/lib/data/query-cache.server";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BusinessTable } from "@/features/performance/tables";
import { GET as overviewJson } from "@/features/overview/download-json";
import { GET as overviewCsv } from "@/features/overview/download";
import { GET as businessCsv } from "@/features/performance/download";
import { getStoreComparison } from "@/features/stores/queries";
import { StoreComparisonTable } from "@/features/stores/comparison-table";
import OverviewPage from "@/features/overview/page";
import { getOverviewReport, getOverview, overviewChanges, type OverviewReport } from "@/features/overview/queries";
import { parseComparisonPlan, slotChanges } from "@/lib/comparison";
import { getBusiness, getPlatforms } from "@/features/performance/queries";
import { businessRatios, platformRatios } from "@/features/performance/measures";
import { overviewTrends, sparklineValues, trendInputs } from "@/features/overview/trends";
import { presentOverviewMeasures } from "@/features/overview/measures";
import { overviewSummaryRows } from "@/features/overview/summary-rows";
import { loadedRevisions, overviewMetrics } from "@/features/overview/metrics";
import { BUSINESS_FIELDS } from "@/features/performance/rows";
import { STANDARD_DEFINITIONS_NOTE, workspaceProblem, workspaceStandardNote } from "@/lib/data/workspace-metrics";
import { ReportPage } from "@/components/shell/report-page";
import { DataRegion } from "@/components/patterns/data-region";
import { reportDates } from "@/lib/filters";
import { parseCsv } from "../../scripts/lib/reconciliation";

vi.unmock("@/lib/request-scope");
vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.current,
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(),
}));
const REVENUE = "order_net_revenue_summary";
const RATE = "session_conversion_rate_summary";
const SESSIONS = "website_sessions_summary";
const ORDERS = "order_count_summary";
const SPEND = "total_ad_spend_summary";
const MER = "marketing_efficiency_ratio_summary";
const AOV = "average_order_value_net_summary";
const NEW_MER = "marketing_efficiency_ratio_new_customers_summary";
const CAC = "customer_acquisition_cost_summary";
const NEW_SHARE = "new_customer_order_share_summary";
/** Each metric's values: first and last day of the current range, its whole total, and the previous range's. */
const SERIES: Record<string, [string, string | null, string, string]> = {
  [REVENUE]: ["30.05", "13.25", "36.123456789", "10"],
  [RATE]: ["0.2", null, "0.125", "0.5"],
  [SPEND]: ["10", "5", "15", "3"],
  [MER]: ["4", "2.5", "3.5", "1"],
  [AOV]: ["12.5", "7", "9.25", "8"],
  [NEW_MER]: ["1.5", "1", "1.25", "0.5"],
  [CAC]: ["11", "14", "12.5", "9"],
  [NEW_SHARE]: ["0.5", "0.3", "0.4", "0.2"],
  [ORDERS]: ["3", "2", "5", "4"],
  // A workspace may scale a count, so it need not be whole.
  [SESSIONS]: ["8.5", "3.25", "11.75", "2.5"],
};
const filters = {
  storeId: "acme-store",
  range: { from: "2026-09-01", to: "2026-09-07" },
  channel: null,
  grain: "week",
} as const;
const previous = { from: "2026-08-25", to: "2026-08-31" };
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
const definitions = { [REVENUE]: 3, [RATE]: 5 };
type Refusal = { status: number; code: string; reason?: string };

function setup() {
  vi.stubEnv("SM_HOSTING", "managed-dev");
  vi.stubEnv("SM_DATA_API_URL", "https://urchin.test/api/app-data/v1");
  vi.stubEnv("SM_DEVELOPER_TOKEN", `smapp_${"e".repeat(43)}`);
  const context = examples.context.valid.find((entry) => entry.case === "developer_token")?.value;
  assert(context);
  const calls: { workspace_metric: Record<string, unknown> }[] = [];
  let enabled: Record<string, number> | undefined;
  let inputs: unknown;
  let broken = false;
  let emptyWorkspace = false;
  let summaryComplete = false;
  const refusals = new Map<string, Refusal>();
  const noSummary = new Set<string>();
  const noStoreRow = new Set<string>();
  function open(active?: Record<string, number>, dependencies?: unknown) {
    inputs = dependencies;
    enabled = active;
    broken = false;
    emptyWorkspace = false;
    refusals.clear();
    summaryComplete = false;
    noSummary.clear();
    noStoreRow.clear();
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
      if (url.endsWith("/context"))
        return Response.json({ ...context, workspace_definitions: enabled, workspace_inputs: inputs });
      const body = JSON.parse(String(init.body));
      const param = (name: string) => body.params?.find((entry: { name: string }) => entry.name === name)?.value;
      const start = param("start_date");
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
      if (body.name === "overview_daily")
        return noSummary.has(start)
          ? rows()
          : rows({ ...standard, ...(summaryComplete ? { latest_date: param("end_date") } : {}) });
      if (body.name === "performance_business") {
        if (noSummary.has(start)) return rows();
        const row = {
          ...Object.fromEntries(Object.keys(BUSINESS_FIELDS).map((k) => [k, null])),
          revenue: "80",
          orders: "4",
          spend: "40",
          first_revenue: "20",
          first_orders: "2",
          repeat_orders: "2",
          repeat_revenue: "60",
          sessions: "10",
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
          delivered_spend: "40",
          delivered_conversions: "2",
        });
      expect(body.name).toBe("workspace_metric");
      calls.push(body);
      const { metric } = body.workspace_metric;
      const refusal = refusals.get(`${metric}@${body.workspace_metric.start}`) ?? refusals.get(metric);
      if (refusal)
        return Response.json(
          {
            error: {
              code: refusal.code,
              message: "Refused.",
              retryable: false,
              request_id: "5d1f0e8a-6c3b-4e8f-9a51-2f7c4b9d0e30",
              ...(refusal.reason ? { reason: refusal.reason } : {}),
            },
          },
          { status: refusal.status },
        );
      if (body.workspace_metric.grain === "store") {
        if (broken) return rows({ sm_store_id: "unlisted", latest_date: "2026-09-03", [metric]: "999" });
        return body.workspace_metric.start === filters.range.from
          ? rows(
              ...(noStoreRow.has(metric)
                ? []
                : [{ sm_store_id: "acme-store", latest_date: "2026-09-03", [metric]: "28" }]),
              { sm_store_id: "other", latest_date: "2026-09-06", [metric]: "30" },
            )
          : rows({ sm_store_id: "other", latest_date: "2026-08-31", [metric]: "15" });
      }
      const [first, last, total, before] = SERIES[metric] ?? [];
      assert(first !== undefined && total !== undefined && before !== undefined, metric);
      if (emptyWorkspace) return rows();
      if (broken && metric === REVENUE) return rows({ metric_date: "2026-08-31", metric_day: null, [metric]: "22" });
      if (body.workspace_metric.start === previous.from)
        return rows(
          { metric_date: null, metric_day: "2026-08-31", [metric]: before },
          { metric_date: "2026-08-31", metric_day: null, [metric]: before },
          { metric_date: null, metric_day: null, [metric]: before },
        );
      // The full total is not the sum of daily values.
      return rows(
        { metric_date: null, metric_day: "2026-09-01", [metric]: first },
        { metric_date: null, metric_day: "2026-09-07", [metric]: last },
        { metric_date: "2026-08-31", metric_day: null, [metric]: first },
        { metric_date: "2026-09-07", metric_day: null, [metric]: last },
        { metric_date: null, metric_day: null, [metric]: total },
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
    /** The daily summary has rows through the end of every range. */
    completeSummary: () => {
      summaryComplete = true;
    },
    /** The daily summary has no rows in the range that starts on `start`. */
    emptySummary: (start: string) => noSummary.add(start),
    /** The metric's own table has no row for the first store. */
    emptyStore: (metric: string) => noStoreRow.add(metric),
    /** Refuse every read of a metric, or only the one that starts on `start`. */
    refuse: (metric: string, refusal: Refusal, start?: string) =>
      refusals.set(start ? `${metric}@${start}` : metric, refusal),
  };
}

const applied = [
  { metric: REVENUE, label: "Net revenue", revision: 3, state: "applied" },
  // Overview has no standard conversion rate, so it shows one only from the workspace.
  { metric: RATE, label: "Conversion rate", revision: 5, otherwise: "hidden", state: "applied" },
];
const UNAVAILABLE = { status: 422, code: "WORKSPACE_DEFINITION_UNAVAILABLE" };
const FAILED = { status: 500, code: "INTERNAL_ERROR" };

it("replaces each declared number with its revision, ratios follow, and restores on the next request", async () => {
  setQueryCacheEnabled(true);
  const api = setup();
  api.open();
  expect((await getOverview(filters)).totals?.netRevenue).toBe("80");
  expect(api.calls).toHaveLength(0);
  api.open(definitions);
  const report = await getOverviewReport(filters, [previous, null]);
  const data = report.current;
  expect(report.baselines[0]?.data?.totals).toMatchObject({ netRevenue: "10", conversionRate: 0.5 });
  expect(data.latestDate).toBe("2026-09-01");
  expect(data.workspace?.status).toEqual(applied);
  expect(data.workspace?.latest.netRevenue).toBe("2026-09-07");
  expect(api.calls).toContainEqual({
    contract_version: 1,
    name: "workspace_metric",
    workspace_metric: {
      metric: REVENUE,
      revision: 3,
      store: "acme-store",
      start: "2026-09-01",
      end: "2026-09-07",
      grain: "week",
    },
  });
  // The contract's own series examples are requests this page makes.
  const vendored = examples.query_request.valid
    .map((entry) => entry.value as { name: string; workspace_metric?: { grain?: string } })
    .filter((value) => value.name === "workspace_metric" && value.workspace_metric?.grain !== "store");
  expect(vendored.length).toBeGreaterThan(0);
  for (const value of vendored) expect(api.calls).toContainEqual(value);

  expect(data.totals).toMatchObject({ netRevenue: "36.123456789", orders: 4, conversionRate: 0.125 });
  // MER and average order value divide the workspace's net revenue by standard spend and orders.
  const presented = presentOverviewMeasures(data.totals, "USD");
  expect(presented.average.amount).toBeCloseTo(36.123456789 / 4, 9);
  expect(presented.mer.amount).toBeCloseTo(36.123456789 / 40, 9);
  expect(presented.conversion_rate.amount).toBe(0.125);
  expect(data.days.map((d) => d.netRevenue)).toEqual(["30.05", "13.25"]);
  expect(overviewSummaryRows(data, filters).map((r) => r.netRevenue)).toEqual(["30.05", "13.25", "36.123456789"]);
  const bindings = overviewMetrics(loadedRevisions(data.workspace?.status));
  expect(bindings.find((m) => m.id === "revenue")).toMatchObject({ source: "Workspace metrics" });
  expect(bindings.find((m) => m.id === "revenue")?.canonical).toBeUndefined();
  expect(bindings.find((m) => m.id === "mer")?.canonical).toBeUndefined();
  expect(bindings.find((m) => m.id === "mer")?.calculation).toContain("with the workspace Net revenue v3");
  expect(bindings.find((m) => m.id === "orders")?.canonical).toBeDefined();
  expect(bindings.find((m) => m.id === "conversion_rate")?.calculation).toContain("v5 of " + RATE);
  for (const mode of ["daily", "cumulative"] as const) {
    const charts = overviewTrends(data.days, filters.range, mode, "USD", undefined, data.workspace?.replaced);
    const revenue = charts.find((c) => c.key === "revenue");
    // A workspace value is never summed, so the cumulative chart keeps it daily and says so.
    expect(revenue?.data.map((d) => d.revenue)).toEqual([30.05, null, null, null, null, null, 13.25]);
    expect(revenue?.label).toBe(mode === "daily" ? "Net revenue" : "Net revenue by day");
    expect(charts.find((c) => c.key === "conversion_rate")?.data[0]?.conversion_rate).toBe(0.2);
    expect(charts.find((c) => c.key === "mer")?.data[0]?.mer).toBeCloseTo(30.05 / 40, 9);
  }
  const business = await getBusiness(filters);
  const total = business.find((row) => row.is_total);
  assert(total);
  expect(total).toMatchObject({ revenue: "36.123456789", conversion_rate: 0.125, workspace: applied });
  expect(businessRatios(total).mer).toBeCloseTo(36.123456789 / 40, 9);
  expect(business.map((row) => row.period_date)).toEqual(["2026-09-07", "2026-08-31", null]);
  const [platform] = await getPlatforms(filters);
  assert(platform);
  expect(platformRatios(platform).cvr).toBe(0.02);
  // Both reports share reads with the same store, period, revision and channels.
  expect(api.calls).toHaveLength(4);

  // A channel filter is sent with each read.
  const online = await getOverview({ ...filters, channel: "online_dtc" });
  expect(online.totals?.netRevenue).toBe("36.123456789");
  expect(api.calls.slice(4).map((call) => call.workspace_metric.channels)).toEqual([["online_dtc"], ["online_dtc"]]);
  // One the contract cannot express keeps the standard values and says why.
  const none = await getOverview({ ...filters, channel: "(none)" });
  expect(none.totals?.netRevenue).toBe("80");
  expect(none.workspace?.replaced).toEqual([]);
  expect(workspaceStandardNote(none.workspace?.status)).toContain(
    "Net revenue uses the standard definition here because this sales channel selection cannot be sent to it (workspace v3)",
  );
  // A marketplace channel such as walmart.com is sent like any other.
  const dotted = await getOverview({ ...filters, channel: "walmart.com" });
  expect(dotted.totals?.netRevenue).toBe("36.123456789");
  expect(api.calls.slice(6).map((call) => call.workspace_metric.channels)).toEqual([["walmart.com"], ["walmart.com"]]);
  // A channel the contract's pattern cannot name keeps the standard values, rather than a failed read.
  const unnamed = await getOverview({ ...filters, channel: "tiktok-shop" });
  expect(unnamed.totals?.netRevenue).toBe("80");
  expect(unnamed.workspace?.status[0]).toMatchObject({ state: "standard", reason: "channel_selection" });
  expect(api.calls).toHaveLength(8);

  api.open({ ...definitions, [REVENUE]: 4 });
  await getOverview(filters);
  expect(api.calls).toHaveLength(9);
  expect(api.calls.at(-1)).toMatchObject({ workspace_metric: { metric: REVENUE, revision: 4 } });
  api.open();
  expect((await getOverview(filters)).totals?.netRevenue).toBe("80");
  expect((await getBusiness(filters)).at(-1)?.revenue).toBe("80");
  expect(api.calls).toHaveLength(9);
});

it("a failed read leaves that number and the ratios it feeds unknown, never standard, and the rest readable", async () => {
  const api = setup();
  api.open(definitions);
  api.failRevenue();
  const data = await getOverview(filters);
  expect(data.workspace?.status.map((item) => item.state)).toEqual(["failed", "applied"]);
  expect(data.totals).toMatchObject({ netRevenue: null, orders: 4, conversionRate: 0.125 });
  expect(data.days[0]?.netRevenue).toBeNull();
  expect(presentOverviewMeasures(data.totals, "USD")).toMatchObject({
    mer: { amount: null },
    average: { amount: null },
  });
  const html = renderToStaticMarkup(
    createElement(BusinessTable, { records: await getBusiness(filters), group: "revenue", filters, currency: "USD" }),
  );
  expect(html).toContain("Custom workspace metric unavailable");
  expect(html).toContain("Could not load the workspace definition for Net revenue.");
  expect(html).toContain("Conversion rate");
  expect(html).toContain("12.50%");
});

it("keeps the standard value with its reason when a definition cannot answer, and asks for a reload when one changed", async () => {
  const api = setup();
  api.open(definitions);
  api.refuse(REVENUE, { status: 422, code: "WORKSPACE_DEFINITION_UNAVAILABLE", reason: "cross_table" });
  api.refuse(RATE, { status: 409, code: "WORKSPACE_DEFINITION_CHANGED" });
  const data = await getOverview(filters);
  expect(data.workspace?.status).toEqual([
    { ...applied[0], state: "standard", reason: "cross_table" },
    { ...applied[1], state: "changed" },
  ]);
  // Net revenue is the standard number again; the changed rate is unknown until the page reloads.
  expect(data.workspace?.replaced).toEqual(["conversionRate"]);
  expect(data.totals).toMatchObject({ netRevenue: "80", conversionRate: null });
  expect(presentOverviewMeasures(data.totals, "USD").mer.amount).toBe(2);
  expect(
    overviewMetrics(loadedRevisions(data.workspace?.status)).find((m) => m.id === "revenue")?.canonical,
  ).toBeDefined();
  expect(workspaceStandardNote(data.workspace?.status)).toBe(
    "Net revenue uses the standard definition here because it reads a different table than this view combines it with (workspace v3).",
  );
  expect(workspaceProblem(data.workspace?.status)?.title).toBe("Workspace definition changed");
  const html = renderToStaticMarkup(
    createElement(BusinessTable, { records: await getBusiness(filters), group: "revenue", filters, currency: "USD" }),
  );
  expect(html).toContain("Workspace definition changed");
  expect(html).toContain("A new revision of the workspace definition for Conversion rate was published");
  expect(html).toContain("because it reads a different table");
});

it("says a number the page shows only from the workspace is hidden when its definition cannot answer", async () => {
  const api = setup();
  api.open(definitions);
  api.refuse(RATE, { ...UNAVAILABLE, reason: "beyond_confirmed_history" });
  const data = await getOverview(filters);
  expect(data.workspace?.replaced).toEqual(["netRevenue"]);
  const note =
    "Conversion rate is not shown here because the dates reach past the store's last confirmed day (workspace v5).";
  expect(workspaceStandardNote(data.workspace?.status)).toBe(note);
  const html = renderToStaticMarkup(
    createElement(BusinessTable, { records: await getBusiness(filters), group: "revenue", filters, currency: "USD" }),
  );
  expect(html).toContain("Conversion rate is not shown here because the dates reach past the store");
  expect(html).not.toContain("Conversion rate uses the standard definition");
});

it("uses one definition per number across the current period and its comparisons", async () => {
  const api = setup();
  api.open(definitions);
  // The current period reaches past the store's last confirmed day; the previous one does not.
  api.refuse(REVENUE, { ...UNAVAILABLE, reason: "beyond_confirmed_history" }, filters.range.from);
  const report = await getOverviewReport(filters, [previous, null]);
  const standardRevenue = [{ ...applied[0], state: "standard", reason: "beyond_confirmed_history" }, applied[1]];
  for (const data of [report.current, report.baselines[0]?.data]) {
    expect(data?.workspace?.status).toEqual(standardRevenue);
    expect(data?.workspace?.replaced).toEqual(["conversionRate"]);
    expect(data?.totals?.netRevenue).toBe("80");
  }
  expect(report.baselines[0]?.data?.totals?.conversionRate).toBe(0.5);

  // A comparison read that fails leaves the number unknown in every period, never workspace in one.
  api.open(definitions);
  api.refuse(RATE, FAILED, previous.from);
  const failed = await getOverviewReport(filters, [previous, null]);
  for (const data of [failed.current, failed.baselines[0]?.data]) {
    expect(data?.workspace?.status).toEqual([applied[0], { ...applied[1], state: "failed" }]);
    expect(data?.totals?.conversionRate).toBeNull();
    expect(data?.days.every((day) => day.conversionRate === null)).toBe(true);
  }
  expect(failed.current.totals?.netRevenue).toBe("36.123456789");
});

it("keeps one definition per number across every store comparison", async () => {
  const api = setup();
  api.open(definitions);
  api.refuse(REVENUE, FAILED, filters.range.from);
  api.refuse(REVENUE, { ...UNAVAILABLE, reason: "beyond_confirmed_history" }, previous.from);
  const portfolio = await getStoreComparison(filters.range, [previous, null]);
  // A range the definition cannot answer keeps the standard number in every range, whatever failed in another.
  expect(portfolio[0]?.workspace).toEqual([{ ...applied[0], state: "standard", reason: "beyond_confirmed_history" }]);
  expect(portfolio[0]?.summary).toMatchObject({ revenue: "80", previous_revenue: "40", latest_date: "2026-09-07" });
});

it("reads a replaced count that is not whole as a number, and never adds it up", async () => {
  const api = setup();
  api.open({ [SESSIONS]: 2 });
  const data = await getOverview(filters);
  expect(data.workspace?.status).toEqual([
    { metric: SESSIONS, label: "Website sessions", revision: 2, state: "applied" },
  ]);
  expect(data.totals?.sessions).toBe(11.75);
  expect(data.days.map((day) => day.sessions)).toEqual([8.5, 3.25]);
  for (const mode of ["daily", "cumulative"] as const) {
    const charts = overviewTrends(data.days, filters.range, mode, "USD", undefined, data.workspace?.replaced);
    expect(charts.find((c) => c.key === "sessions")?.data.map((d) => d.sessions)).toEqual([
      8.5,
      null,
      null,
      null,
      null,
      null,
      3.25,
    ]);
  }
  // Long sparklines still group the standard measures by week beside it.
  const long = Array.from({ length: 63 }, () => data.days[0]);
  expect(sparklineValues(long, "revenue", "USD", data.workspace?.replaced)).toHaveLength(9);
  expect(sparklineValues(long, "sessions", "USD", data.workspace?.replaced)).toHaveLength(63);
  const total = (await getBusiness(filters)).find((row) => row.is_total);
  assert(total);
  expect(total.sessions).toBe(11.75);
  expect(businessRatios(total).cps).toBeCloseTo(40 / 11.75, 9);
});

it("reads the roster once per range and keeps each store's coverage to the numbers it shows", async () => {
  const api = setup();
  api.open(definitions);
  const portfolio = await getStoreComparison(filters.range, [previous, null]);
  // Stores shows no conversion rate, so only net revenue is read.
  expect(api.calls).toHaveLength(2);
  expect(api.calls[0]).toMatchObject({
    workspace_metric: { metric: REVENUE, grain: "store", stores: ["acme-store", "other"], revision: 3 },
  });
  expect(portfolio[0]?.workspace).toEqual([applied[0]]);
  // Revenue's read covers 2026-09-03, before the summary's 2026-09-07, and found no previous row.
  expect(portfolio[0]?.summary).toMatchObject({
    revenue: "28",
    orders: 4,
    previous_revenue: null,
    latest_date: "2026-09-03",
    previous_latest_date: null,
  });
  // A store with no summary rows is complete through its workspace reads alone.
  expect(portfolio[1]?.dataStart).toBe("2026-08-28");
  expect(portfolio[1]?.summary).toMatchObject({
    revenue: "30",
    orders: null,
    latest_date: "2026-09-06",
    previous_revenue: "15",
    previous_latest_date: "2026-08-31",
  });
  api.failRevenue();
  const invalid = await getStoreComparison(filters.range, [null, null]);
  expect(invalid[0]?.workspace?.map((item) => item.state)).toEqual(["failed"]);
  // A failed read leaves revenue unknown but keeps the summary's status date.
  expect(invalid[0]?.summary).toMatchObject({ revenue: null, orders: 4, latest_date: "2026-09-07" });
});

/** Every string in a rendered element tree, without running its components. */
function textIn(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(textIn);
  if (node && typeof node === "object" && "props" in node)
    return Object.values((node as { props: Record<string, unknown> }).props).flatMap(textIn);
  return [];
}

it("says a page shows standard calculations unless it applies the workspace's definitions", async () => {
  const api = setup();
  const says = async (appliesDefinitions?: boolean) =>
    textIn(
      await ReportPage({
        title: "New page",
        description: "Added without thinking about definitions.",
        pathname: "/new-page",
        params: { store: "acme-store" },
        sources: [{ relation: "obt_orders", scope: "Orders" }],
        ...(appliesDefinitions === undefined ? {} : { appliesDefinitions }),
        children: () => null,
      }),
    ).includes(STANDARD_DEFINITIONS_NOTE);
  api.open(definitions);
  expect(await says()).toBe(true);
  expect(await says(true)).toBe(false);
  // A workspace with no definitions of its own has nothing to compare with.
  api.open();
  expect(await says()).toBe(false);
});

it("exports whole-period values and the replaced conversion rate on both reports", async () => {
  const api = setup();
  api.open(definitions);
  for (const handler of [overviewCsv, businessCsv]) {
    const response = await handler(
      new Request("http://127.0.0.1:3000/export?store=acme-store&grain=week&from=2026-09-01&to=2026-09-07"),
    );
    const csv = await response.text();
    expect(response.status, csv).toBe(200);
    expect(csv).toContain("conversion_rate");
    expect(csv).toContain("workspace_definitions");
    expect(csv).toContain("order_net_revenue_summary v3; session_conversion_rate_summary v5");
    expect(csv).toContain("36.123456789");
    expect(csv).toContain("0.125");
  }
});

it("downloads a replaced MER in the report's own column, and ratios that divide the numbers beside them", async () => {
  const api = setup();
  const total = async (replaced: Record<string, number>) => {
    api.open(replaced);
    const url = "http://127.0.0.1:3000/export?store=acme-store&grain=week&from=2026-09-01&to=2026-09-07";
    const csv = await (await businessCsv(new Request(url))).text();
    expect(csv.split("\r\n", 1).join().match(/"mer"/g)).toHaveLength(1);
    const row = parseCsv(csv).find((item) => item.row_type === "total");
    assert(row);
    return row;
  };
  const own = await total({ [MER]: 4 });
  expect(own.mer).toBe("3.5");
  expect(own).not.toHaveProperty("conversion_rate");
  const followed = await total({ [REVENUE]: 3 });
  expect(followed.revenue).toBe("36.123456789");
  expect(Number(followed.mer)).toBeCloseTo(36.123456789 / 40, 9);
});

it("names the applied definitions in the Overview JSON download", async () => {
  const api = setup();
  api.open(definitions);
  const response = await overviewJson(
    new Request(
      "http://127.0.0.1:3000/overview/export.json?store=acme-store&grain=week&from=2026-09-01&to=2026-09-07&compare=off&compare2=off",
    ),
  );
  const body = await response.json();
  expect(body.context.workspace).toEqual(applied);
  expect(body.context.metrics).toContainEqual(
    expect.objectContaining({ id: "revenue", canonicalMetric: null, source: "Workspace metrics" }),
  );
  expect(body.context.metrics).toContainEqual(
    expect.objectContaining({ id: "conversion_rate", canonicalMetric: null }),
  );
  expect(body.results.current.totals.netRevenue).toBe("36.123456789");
});

it("treats empty BigQuery GROUPING SETS (0 rows) as an empty period instead of unavailable", async () => {
  const api = setup();
  api.open(definitions);
  api.emptyPeriod();
  const data = await getOverview(filters);
  expect(data.workspace?.status).toEqual(applied);
  expect(data.totals).toMatchObject({ netRevenue: null, conversionRate: null, orders: 4 });
  const business = await getBusiness(filters);
  expect(business[0]?.workspace).toEqual(applied);
  expect(business.find((row) => row.is_total)).toMatchObject({ revenue: null, conversion_rate: null });
});

it("dates a comparison by the earliest coverage among its inputs, and hides it as standard ones are", () => {
  const plan = parseComparisonPlan({}, filters.range, "2026-09-20");
  const workspace = (latest: string) => ({ status: [], replaced: ["netRevenue"], latest: { netRevenue: latest } });
  const report = {
    current: { latestDate: "2026-09-05", workspace: workspace("2026-09-07") },
    baselines: [{ data: { latestDate: "2026-08-30", workspace: workspace("2026-08-31") } }, null],
    coverage: { latest_date: null, previous_latest_date: null },
  } as unknown as OverviewReport;
  expect(overviewChanges(report, plan, ["netRevenue"])[0]).toEqual({ show: true, issue: null });
  // Average order value also reads standard orders, so the summary's earlier date bounds it.
  expect(overviewChanges(report, plan, ["netRevenue", "orders"])).toEqual(
    slotChanges(plan, { latest_date: "2026-09-05", previous_latest_date: "2026-08-30" }),
  );
  const dataStart = { date: "2026-08-28", label: "Aug 28, 2026" };
  expect(overviewChanges(report, { ...plan, dataStart }, ["netRevenue"])[0]).toMatchObject({
    show: false,
    issue: expect.stringContaining("data begins on Aug 28, 2026"),
  });
  expect(overviewChanges(report, { ...plan, historyTimedOut: true }, ["netRevenue"])[0]).toMatchObject({
    show: false,
    issue: expect.stringContaining("history took too long"),
  });
});

it("uses the standard operands together for a refused ratio and retains independently readable values", async () => {
  const api = setup();
  for (const key of ["total_ad_spend_summary", "marketing_efficiency_ratio_summary"]) {
    api.open({ [REVENUE]: 3, [key]: 4 });
    api.refuse(key, { ...UNAVAILABLE, reason: "missing_inputs" });
    const data = await getOverview(filters);
    expect(data.totals?.netRevenue).toBe("36.123456789");
    // A fallback uses the standard coverage even if the separate revenue
    // card reached a different date.
    expect(trendInputs("mer", data.workspace?.replaced ?? [], data.workspace?.standard)).toEqual([]);
    expect(presentOverviewMeasures(data.totals, "USD").mer.amount).toBe(2);
    expect(
      overviewMetrics(loadedRevisions(data.workspace?.status), data.workspace?.standard).find(
        (item) => item.id === "mer",
      )?.calculation,
    ).not.toContain("workspace Net revenue");
    const business = await getBusiness(filters);
    const total = business.find((row) => row.is_total);
    assert(total);
    expect(businessRatios(total).mer).toBe(2);
  }
});

it("reads a workspace's own average order value whole, and divides the standard numbers when it is refused", async () => {
  const api = setup();
  api.open({ [REVENUE]: 3, [AOV]: 4 });
  const data = await getOverview(filters);
  // The definition's own values, never the revenue and orders shown divided.
  expect(presentOverviewMeasures(data.totals, "USD").average.amount).toBe(9.25);
  expect(data.days.map((day) => presentOverviewMeasures(day, "USD").average.amount)).toEqual([12.5, 7]);
  expect(trendInputs("average", data.workspace?.replaced ?? [], data.workspace?.standard)).toEqual(["average"]);
  const average = overviewMetrics(loadedRevisions(data.workspace?.status)).find((item) => item.id === "average");
  expect(average?.canonical).toBeUndefined();
  expect(average?.calculation).toContain(`v4 of ${AOV}`);
  const total = (await getBusiness(filters)).find((row) => row.is_total);
  assert(total);
  expect(businessRatios(total).average).toBe(9.25);

  api.refuse(AOV, { ...UNAVAILABLE, reason: "missing_inputs" });
  const refused = await getOverview(filters);
  expect(refused.totals?.netRevenue).toBe("36.123456789");
  expect(presentOverviewMeasures(refused.totals, "USD").average.amount).toBe(20);
  const standard = (await getBusiness(filters)).find((row) => row.is_total);
  assert(standard);
  expect(businessRatios(standard).average).toBe(20);
});

it("reads a workspace's own New customer MER, CAC and new customer % of orders whole, and divides the standard numbers when one is refused", async () => {
  const api = setup();
  api.open({ [SPEND]: 2, [NEW_MER]: 4, [CAC]: 5, [NEW_SHARE]: 6 });
  const totals = async () => {
    const total = (await getBusiness(filters)).find((row) => row.is_total);
    assert(total);
    return businessRatios(total);
  };
  // The definitions' own values, never the revenue, spend and orders shown divided.
  expect(await totals()).toMatchObject({ new_customer_mer: 1.25, cac: 12.5, new_customer_share: 0.4 });

  for (const metric of [NEW_MER, CAC, NEW_SHARE]) api.refuse(metric, { ...UNAVAILABLE, reason: "missing_inputs" });
  // 20 of new revenue from 2 new orders over the summary's own 40 of spend, not the workspace's 15.
  expect(await totals()).toMatchObject({ new_customer_mer: 0.5, cac: 20, new_customer_share: 0.5 });

  // An undefined ratio follows the workspace's spend.
  api.open({ [SPEND]: 2 });
  expect((await totals()).cac).toBe(7.5);
});

it("counts missing summary revenue as zero for a spend-only date", async () => {
  const api = setup();
  api.open({ total_ad_spend_summary: 2 });
  const data = await getOverview(filters);
  const day = data.days.find((row) => row.date === "2026-09-07");
  assert(day);
  expect(presentOverviewMeasures(day, "USD").mer.amount).toBe(0);
  const period = (await getBusiness(filters)).find((row) => row.period_date === "2026-09-07");
  assert(period);
  expect(businessRatios(period).mer).toBe(0);
});

it("pins composed revisions in the cache and fills absent sums only when the other side has rows", async () => {
  setQueryCacheEnabled(true);
  const api = setup();
  const input = "order_gross_revenue_summary";
  for (const revision of [1, 2]) {
    api.open({ [REVENUE]: 3, [input]: revision }, { [REVENUE]: { keys: [input, REVENUE], zero_when_absent: true } });
    api.emptyPeriod();
    const data = await getOverview(filters);
    expect(data.totals?.netRevenue).toBe("0");
    expect(presentOverviewMeasures(data.totals, "USD").mer.amount).toBe(0);
    expect(data.workspace?.status[0]).toMatchObject({ dependencies: { [input]: revision } });
    expect(api.calls.at(-1)?.workspace_metric.revisions).toEqual({ [input]: revision, [REVENUE]: 3 });
  }
  expect(api.calls).toHaveLength(2);
});

/** The Overview report body as the page renders it, over a current period and the previous one. */
async function overviewHtml() {
  const frame = await OverviewPage({ searchParams: Promise.resolve({ grain: filters.grain }) });
  const { children } = frame.props as ComponentProps<typeof ReportPage>;
  const plan = parseComparisonPlan({}, filters.range, "2026-09-20");
  const body = children({
    filters: { storeId: filters.storeId, range: filters.range },
    plan,
    planWithCoverage: Promise.resolve(plan),
    params: {},
    dates: reportDates({}, filters.range, null),
    today: "2026-09-20",
    timeZone: "UTC",
    currency: "USD",
    publicDemo: false,
  });
  const find = (node: unknown): ReactElement<ComponentProps<typeof DataRegion>> | undefined => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (!node || typeof node !== "object" || !("props" in node)) return undefined;
    const element = node as ReactElement<ComponentProps<typeof DataRegion>>;
    return element.type === DataRegion ? element : find((element.props as { children?: unknown }).children);
  };
  const region = find(body);
  assert(region);
  return renderToStaticMarkup(await region.props.children(await region.props.load()));
}

it("compares a period that has workspace rows but no summary rows", async () => {
  const api = setup();
  api.open({ [REVENUE]: 3 });
  api.emptySummary(previous.from);
  expect(await overviewHtml()).toContain("Website sessions");
  const { current, baselines } = await getOverviewReport(filters, [previous, null]);
  const before = baselines[0]?.data?.totals;
  expect(before).toMatchObject({ netRevenue: "10", orders: 0, adSpend: "0", sessions: 0n });
  // A standard number keeps the page's own type in every period, so it compares with itself.
  for (const key of ["netRevenue", "orders", "adSpend", "sessions"] as const)
    expect(typeof before?.[key], key).toBe(typeof current.totals?.[key]);
  // A workspace count is a number in every period, with or without rows.
  api.open({ [SESSIONS]: 2 }, { [SESSIONS]: { keys: [SESSIONS], zero_when_absent: true } });
  api.emptyPeriod();
  expect((await getOverview(filters)).totals?.sessions).toBe(0);

  // Performance fills the same standard counts.
  api.open({ [REVENUE]: 3 });
  const present = (await getBusiness(filters)).find((row) => row.is_total);
  api.emptySummary(filters.range.from);
  const absent = (await getBusiness(filters)).find((row) => row.is_total);
  expect(absent).toMatchObject({ revenue: "36.123456789", orders: 0, spend: "0", sessions: 0n });
  for (const key of ["orders", "spend", "sessions"] as const)
    expect(typeof absent?.[key], key).toBe(typeof present?.[key]);
});

it("refuses a CSV with a number it could not read, and names a definition it skipped with the reason", async () => {
  const api = setup();
  const url = "http://127.0.0.1:3000/export?store=acme-store&grain=week&from=2026-09-01&to=2026-09-07";
  for (const handler of [overviewCsv, businessCsv]) {
    api.open(definitions);
    api.refuse(REVENUE, FAILED);
    const failed = await handler(new Request(url));
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({
      title: "Custom workspace metric unavailable",
      remedy: "Could not load the workspace definition for Net revenue. Reload the page to try again.",
    });
    api.open(definitions);
    api.refuse(REVENUE, { status: 409, code: "WORKSPACE_DEFINITION_CHANGED" });
    const changed = await handler(new Request(url));
    expect(changed.status).toBe(503);
    expect(await changed.json()).toMatchObject({ title: "Workspace definition changed" });

    api.open(definitions);
    api.refuse(REVENUE, { ...UNAVAILABLE, reason: "cross_table" });
    const skipped = await handler(new Request(url));
    const csv = await skipped.text();
    expect(skipped.status, csv).toBe(200);
    expect(csv).toContain('"80"');
    expect(csv).toContain(`"${RATE} v5"`);
    expect(csv).toContain('"workspace_definitions_skipped"');
    expect(csv).toContain(`"${REVENUE} v3: it reads a different table than this view combines it with"`);

    // A workspace with no definitions downloads the columns it always did.
    api.open();
    expect(await (await handler(new Request(url))).text()).not.toContain("workspace_definitions");
  }
});

it("reads the conversion rate only from its own definition, never as orders divided by sessions", async () => {
  const api = setup();
  api.open({ [ORDERS]: 1, [SESSIONS]: 2 });
  const data = await getOverview(filters);
  expect(data.totals).toMatchObject({ orders: 5, sessions: 11.75 });
  expect(data.totals).not.toHaveProperty("conversionRate");
  expect(
    overviewTrends(data.days, filters.range, "daily", "USD", undefined, data.workspace?.replaced).map((c) => c.key),
  ).not.toContain("conversion_rate");
  const table = async () =>
    renderToStaticMarkup(
      createElement(BusinessTable, { records: await getBusiness(filters), group: "revenue", filters, currency: "USD" }),
    );
  expect(await table()).not.toContain("Conversion rate");
  expect(await overviewHtml()).not.toContain("Conversion rate");

  api.open({ session_conversion_rate_summary: 5 });
  expect((await getOverview(filters)).totals?.conversionRate).toBe(0.125);
  expect(await table()).toContain("12.50%");
  expect(await overviewHtml()).toContain("Conversion rate");
});

it("divides repeat revenue by standard net revenue, and says the workspace's is left out", async () => {
  const api = setup();
  const purchases = async () =>
    renderToStaticMarkup(
      createElement(BusinessTable, {
        records: await getBusiness(filters),
        group: "purchases",
        filters,
        currency: "USD",
      }),
    );
  const note =
    "New and repeat revenue, including Repeat / net revenue, uses SourceMedium&#x27;s standard definitions, not the workspace Net revenue v3.";
  api.open();
  const plain = await purchases();
  expect(plain).toContain("75.00%");
  expect(plain).not.toContain("standard definitions");
  api.open({ [REVENUE]: 3 });
  for (const row of await getBusiness(filters))
    expect(businessRatios(row).repeat_share).toBe(row.period_date === "2026-09-07" ? null : 0.75);
  const html = await purchases();
  expect(html).toContain("75.00%");
  expect(html).toContain(note);
  // A definition that was not used is already named by its own note.
  api.refuse(REVENUE, { ...UNAVAILABLE, reason: "cross_table" });
  expect(await purchases()).not.toContain("New and repeat revenue, including");
});

it("dates a store by the numbers that have rows when a definition counts a missing side as zero", async () => {
  const api = setup();
  const spend = (zero_when_absent: boolean) => ({ [SPEND]: { keys: [SPEND], zero_when_absent } });
  const status = async () => {
    const data = await getStoreComparison(filters.range, [previous, null]);
    const html = renderToStaticMarkup(
      createElement(StoreComparisonTable, {
        data: data.slice(0, 1),
        range: filters.range,
        plan: parseComparisonPlan({}, filters.range, "2026-09-20"),
        params: {},
        dates: reportDates({}, filters.range, null).fixed,
        now: new Date("2026-09-20T12:00:00Z"),
      }),
    );
    return { summary: data[0]?.summary, html };
  };
  api.open({ [SPEND]: 2 }, spend(true));
  api.emptyStore(SPEND);
  const zero = await status();
  expect(zero.summary).toMatchObject({
    revenue: "80",
    spend: "0",
    previous_spend: "0",
    latest_date: "2026-09-07",
    previous_latest_date: "2026-08-30",
  });
  expect(zero.html).toContain("Sep 7, 2026");
  expect(zero.html).not.toContain("No rows in selected period");

  // Net revenue with its own rows still dates the store.
  api.open({ [REVENUE]: 3, [SPEND]: 2 }, spend(true));
  api.emptyStore(SPEND);
  expect((await status()).summary).toMatchObject({ revenue: "28", spend: "0", latest_date: "2026-09-03" });

  // Without that rule the value is unknown, and so is its coverage.
  api.open({ [SPEND]: 2 }, spend(false));
  api.emptyStore(SPEND);
  const unknown = await status();
  expect(unknown.summary).toMatchObject({ spend: null, latest_date: null });
  expect(unknown.html).toContain("No rows in selected period");
});

it("shows revenue drivers only when net revenue and orders use the same definitions as average order value", async () => {
  const api = setup();
  const refusal = { ...UNAVAILABLE, reason: "cross_table" };
  const drivers = async (active: Record<string, number>, ...refused: string[]) => {
    api.open(active);
    api.completeSummary();
    for (const metric of refused) api.refuse(metric, refusal);
    return (await overviewHtml()).includes('aria-label="Revenue drivers"');
  };
  const both = { [REVENUE]: 3, [ORDERS]: 1 };
  expect(await drivers(both)).toBe(true);
  // Average order value then divides the workspace's net revenue by standard orders, and so does the split.
  expect(await drivers({ [REVENUE]: 3 })).toBe(true);
  // With one refused, average order value is standard, so it cannot split a change that reads the other's definition.
  expect(await drivers(both, ORDERS)).toBe(false);
  expect(await drivers(both, REVENUE)).toBe(false);
  // With both refused, everything is standard again.
  expect(await drivers(both, ORDERS, REVENUE)).toBe(true);
  expect(await drivers({})).toBe(true);
  // A workspace's own average order value is not the revenue and orders shown divided.
  expect(await drivers({ [AOV]: 1 })).toBe(false);
  // Refused, average order value is standard, so it cannot split a change that reads the workspace's net revenue.
  expect(await drivers({ [REVENUE]: 3, [AOV]: 1 }, AOV)).toBe(false);
  expect(await drivers({ [AOV]: 1 }, AOV)).toBe(true);
});

it("labels a standard ratio's trend point with its value when the workspace has no row that day", async () => {
  const api = setup();
  api.open({ [REVENUE]: 3, [SPEND]: 2 });
  api.refuse(SPEND, { ...UNAVAILABLE, reason: "cross_table" });
  api.emptyPeriod();
  const data = await getOverview(filters);
  for (const mode of ["daily", "cumulative"] as const) {
    const charts = overviewTrends(data.days, filters.range, mode, "USD", undefined, data.workspace?.replaced);
    const [plotted, gap] = charts.find((chart) => chart.key === "mer")?.data ?? [];
    expect(plotted).toMatchObject({ mer: 2, mer__display: "2.00x" });
    expect(gap).toMatchObject({ mer: null, mer__display: "No data" });
  }
});

it("emits no synthetic total row for empty Overview and Performance ranges with active workspace definitions", async () => {
  const api = setup();
  api.open(definitions);
  api.emptySummary(filters.range.from);
  api.emptyPeriod();

  const overview = await getOverview(filters);
  expect(overview.days).toEqual([]);
  expect(overview.summaries).toEqual([]);
  expect(overview.totals).toBeNull();
  expect(overviewSummaryRows(overview, filters)).toEqual([]);

  const base = "http://127.0.0.1:3000";
  const overviewResponse = await overviewCsv(
    new Request(`${base}/overview/export?store=acme-store&from=2026-09-01&to=2026-09-07&grain=week`),
  );
  expect(overviewResponse.status).toBe(200);
  expect(parseCsv(await overviewResponse.text())).toEqual([]);

  const businessResponse = await businessCsv(
    new Request(`${base}/performance/export?store=acme-store&from=2026-09-01&to=2026-09-07&view=business&grain=week`),
  );
  expect(businessResponse.status).toBe(200);
  expect(parseCsv(await businessResponse.text())).toEqual([]);

  // A workspace failure on an otherwise empty range still surfaces as a 503 export error.
  api.open(definitions);
  api.emptySummary(filters.range.from);
  api.refuse(REVENUE, { status: 500, code: "INTERNAL_ERROR" });
  expect(
    (
      await overviewCsv(
        new Request(`${base}/overview/export?store=acme-store&from=2026-09-01&to=2026-09-07&grain=week`),
      )
    ).status,
  ).toBe(503);
  expect(
    (
      await businessCsv(
        new Request(
          `${base}/performance/export?store=acme-store&from=2026-09-01&to=2026-09-07&view=business&grain=week`,
        ),
      )
    ).status,
  ).toBe(503);
});
