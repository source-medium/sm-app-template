/** What the app's exports show, stated as SourceMedium's release check reads it. It judges nothing. */
import { geographyBindings } from "../../src/features/geography/metrics";
import { overviewBindings } from "../../src/features/overview/metrics";
import type { MetricBinding } from "../../src/lib/metric-binding";
import { datesInRange } from "../../src/lib/filters";
import { parseCsv } from "./reconciliation";

export type Window = { from: string; to: string };
export type NumbersRequest = {
  version: 1;
  store: string;
  warehouse: { project: string; transformed: string; metadata: string };
  windows: Window[];
  channels: (string | null)[];
};
export type ShownNumber = Window & {
  output: string;
  where: Record<string, string>;
  value: string | null;
} & ({ metric: string } | { ratio: Pair });
/** Two catalog metrics divided, for a ratio the catalog does not publish itself. */
type Pair = readonly [string, string];
export type Report = {
  page: string;
  /** Prefix of each output's name; a page can export more than one table. */
  name: string;
  path: string;
  query: Record<string, string>;
  /** The report also owes a row for each day of the window. */
  daily: boolean;
  /** Each exported column and the catalog metric it claims to be, or two divided, or null when it claims none. */
  claims: Record<string, string | Pair | null>;
};

/** The metric a report's own definition panel binds a measure to. */
function bound(bindings: readonly MetricBinding[], id: string): string {
  const name = bindings.find((binding) => binding.id === id)?.canonical?.metric_name;
  if (!name) throw new Error(`No published metric is bound to ${id}`);
  return name;
}

const geography = geographyBindings("processed");
export const REPORTS: readonly Report[] = [
  {
    page: "/overview",
    name: "overview",
    path: "/overview/export",
    query: { grain: "day" },
    daily: true,
    claims: {
      net_revenue: bound(overviewBindings, "revenue"),
      summary_orders: bound(overviewBindings, "orders"),
      ad_spend: bound(overviewBindings, "spend"),
      website_sessions: bound(overviewBindings, "sessions"),
    },
  },
  {
    page: "/performance",
    name: "performance.business",
    path: "/performance/export",
    query: { view: "business", grain: "day" },
    daily: true,
    claims: {
      gross: "order_gross_revenue_summary",
      discounts: "order_discounts_summary",
      demand: "order_gross_revenue_after_discounts_summary",
      refunds: "order_refunds_summary",
      revenue: "order_net_revenue_summary",
      spend: "total_ad_spend_summary",
      first_revenue: null,
      repeat_revenue: null,
      orders: "order_count_summary",
      first_orders: "new_customer_order_count_summary",
      repeat_orders: "repeat_customer_order_count_summary",
      sessions: "website_sessions_summary",
      net_revenue_per_order: ["order_net_revenue_summary", "order_count_summary"],
      mer: "marketing_efficiency_ratio_summary",
      spend_per_order: ["total_ad_spend_summary", "order_count_summary"],
      spend_per_session: ["total_ad_spend_summary", "website_sessions_summary"],
      spend_fraction_of_net_revenue: ["total_ad_spend_summary", "order_net_revenue_summary"],
      first_revenue_per_order: null,
      repeat_revenue_per_order: null,
      repeat_fraction_of_net_revenue: null,
    },
  },
  {
    page: "/performance",
    name: "performance.platforms",
    path: "/performance/export",
    query: { view: "platforms", grain: "day" },
    daily: true,
    claims: {
      spend: "total_ad_spend",
      impressions: "total_ad_impressions",
      clicks: "total_ad_clicks",
      conversions: "platform_reported_conversions",
      revenue: "platform_reported_revenue",
      delivered_spend: null,
      delivered_conversions: null,
      ctr_fraction: "click_through_rate",
      cpm: "cost_per_thousand_impressions",
      cpc: "cost_per_click",
      platform_cvr_fraction: "conversion_rate",
      platform_roas: "platform_return_on_ad_spend",
      platform_revenue_per_conversion: "platform_revenue_per_conversion",
      platform_cpo: "platform_cost_per_conversion",
    },
  },
  {
    page: "/geography",
    name: "geography",
    path: "/geography/export",
    query: { date_basis: "processed" },
    daily: false,
    claims: { net_revenue: bound(geography, "revenue"), valid_orders: bound(geography, "orders") },
  },
];

/** The export a report's page would download for one store, window and channel. */
export function exportPath(report: Report, store: string, window: Window, channel: string | null): string {
  // An empty channel is an explicit All, whatever app.config.ts defaults to.
  const query = { ...report.query, store, ...window, sales_channel: channel ?? "" };
  return `${report.path}?${new URLSearchParams(query)}`;
}

/**
 * One export's rows as numbers. A sample, another store or other dates is an error, never a number.
 * A total or day the export leaves out shows a blank, which the check judges like any other value.
 */
export function numbersFrom(
  report: Report,
  csv: string,
  store: string,
  window: Window,
  channel: string | null,
): ShownNumber[] {
  const rows = parseCsv(csv);
  for (const row of rows)
    if (row.data_mode !== "live" || row.store_id !== store || row.from !== window.from || row.to !== window.to)
      throw new Error(`${report.name}: the export is not live data for the store and dates asked for`);
  const shown: (Window & { row?: Record<string, string> })[] = rows.flatMap((row) => {
    if (row.row_type === "total") return [{ ...window, row }];
    if (row.row_type !== "period") return [];
    if (!row.period_from || !row.period_to) throw new Error(`${report.name}: a period row has no dates`);
    return [{ from: row.period_from, to: row.period_to, row }];
  });
  const owed = [window, ...(report.daily ? datesInRange(window).map((date) => ({ from: date, to: date })) : [])];
  const where: Record<string, string> = channel === null ? {} : { sm_channel: channel };
  const absent = owed.filter((due) => !shown.some((item) => item.from === due.from && item.to === due.to));
  return [...shown, ...absent].flatMap(({ from, to, row }: (typeof shown)[number]) =>
    Object.entries(report.claims).flatMap(([column, claim]) => {
      const value = row ? row[column] : "";
      if (value === undefined) throw new Error(`${report.name}: the export has no ${column} column`);
      if (claim === null) return [];
      return [
        {
          output: `${report.name}.${column}`,
          ...(typeof claim === "string" ? { metric: claim } : { ratio: claim }),
          from,
          to,
          where,
          value: value === "" ? null : value,
        } satisfies ShownNumber,
      ];
    }),
  );
}

/** What the app shows that this does not report. */
export function skipped(pages: readonly string[]): { output: string; reason: string }[] {
  return [
    ...pages
      .filter((page) => !REPORTS.some((report) => report.page === page))
      .map((page) => ({ output: page, reason: "the page has no export of period totals to read" })),
    ...REPORTS.flatMap((report) =>
      Object.entries(report.claims)
        .filter(([, claim]) => claim === null)
        .map(([column]) => ({ output: `${report.name}.${column}`, reason: "names no catalog metric" })),
    ),
    { output: "geography.locations", reason: "rows split by location are not compared yet" },
  ];
}
