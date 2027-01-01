/** What the app's exports show, stated as SourceMedium's release check reads it. It judges nothing. */
import { hasReportPage } from "./report-page";
import { AD_PLATFORM_ALIASES } from "../../src/lib/ad-platforms";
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
type Claimed = Window & { output: string; where: Record<string, string> } & ({ metric: string } | { ratio: Pair });
export type ShownNumber = Claimed & { value: string | null };
/** One measure in every row an export splits by, each named by the stored values it is of. */
export type ShownList = Claimed & Split & { rows: { of: Group; value: string | null }[] };
type Split = {
  /** The warehouse columns the rows are split by. */
  by: string[];
  /** Stored values of one column that share a row; the first stands for them. */
  joined: Record<string, Group[]>;
  /** The export leaves rows out on purpose, such as past a limit. */
  some: boolean;
};
type Group = (string | null)[];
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
  /** The report takes no sales channel. */
  allChannels?: true;
  /** The report has no row for the window as a whole. */
  noTotal?: true;
  /** Rows split by stored columns, and the stored values a row is of: null when it is not one of them. */
  split?: Split;
  of?: (row: Record<string, string>) => Group | null;
  /** Each exported column and the catalog metric it claims to be, or two divided, or null when it claims none. */
  claims: Record<string, string | Pair | null>;
};

/** The metric a report's own definition panel binds a measure to. */
function bound(bindings: readonly MetricBinding[], id: string): string {
  const name = bindings.find((binding) => binding.id === id)?.canonical?.metric_name;
  if (!name) throw new Error(`No published metric is bound to ${id}`);
  return name;
}

// A copy can remove the Overview or Geography route and its feature together. A present
// route must still load its own bindings, even when missing from the menu.
async function overviewReports(): Promise<Report[]> {
  if (!hasReportPage("/overview")) return [];
  const metrics = "../../src/features/overview/metrics.ts";
  const { overviewBindings } = await import(metrics);
  return [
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
  ];
}

async function geographyReports(): Promise<Report[]> {
  if (!hasReportPage("/geography")) return [];
  const metrics = "../../src/features/geography/metrics.ts";
  const { geographyBindings } = await import(metrics);
  const geography = geographyBindings("processed");
  return [
    {
      page: "/geography",
      name: "geography",
      path: "/geography/export",
      query: { date_basis: "processed" },
      daily: false,
      split: {
        by: ["order_shipping_country_code"],
        // The app shows a code in capitals, and one it has not as (unknown).
        joined: {
          order_shipping_country_code: [
            [null, "", "(unknown)"],
            ["UNKNOWN", "Unknown"],
          ],
        },
        some: false,
      },
      of: (row) => (row.row_type === "group" ? [row.location ?? null] : null),
      claims: { net_revenue: bound(geography, "revenue"), valid_orders: bound(geography, "orders") },
    },
  ];
}

const NO_PLATFORM = "(unknown platform)";
/** Each platform's key with the older keys the app reads as it. */
const platformKeys = [...new Set(AD_PLATFORM_ALIASES.values())].map((key) => [
  key,
  ...[...AD_PLATFORM_ALIASES].filter(([, first]) => first === key).map(([alias]) => alias),
]);
export const REPORTS: readonly Report[] = [
  ...(await overviewReports()),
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
      first_revenue: "new_customer_order_net_revenue_summary",
      repeat_revenue: "repeat_customer_order_net_revenue_summary",
      orders: "order_count_summary",
      first_orders: "new_customer_order_count_summary",
      repeat_orders: "repeat_customer_order_count_summary",
      sessions: "website_sessions_summary",
      net_revenue_per_order: "average_order_value_net_summary",
      mer: "marketing_efficiency_ratio_summary",
      new_customer_mer: "marketing_efficiency_ratio_new_customers_summary",
      customer_acquisition_cost: "customer_acquisition_cost_summary",
      new_customer_fraction_of_orders: "new_customer_order_share_summary",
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
  ...(await geographyReports()),
  {
    page: "/paid-marketing",
    name: "paid_marketing.campaigns",
    path: "/paid-marketing/export",
    query: {},
    daily: false,
    allChannels: true,
    noTotal: true,
    split: {
      by: ["source_system", "ad_campaign_id"],
      joined: { source_system: [[null, NO_PLATFORM], ...platformKeys] },
      some: true,
    },
    of: (row) => [row.ad_platform ?? null, row.campaign_id ?? null],
    claims: {
      spend: "total_ad_spend",
      impressions: "total_ad_impressions",
      clicks: "total_ad_clicks",
      platform_conversions: "platform_reported_conversions",
      platform_revenue: "platform_reported_revenue",
      ctr_fraction: "click_through_rate",
      cpc: "cost_per_click",
      platform_roas: "platform_return_on_ad_spend",
    },
  },
];

/** The export a report's page would download for one store, window and channel. */
export function exportPath(report: Report, store: string, window: Window, channel: string | null): string {
  // An empty channel is an explicit All, whatever app.config.ts defaults to.
  const query = { ...report.query, store, ...window, ...(report.allChannels ? {} : { sales_channel: channel ?? "" }) };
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
): { numbers: ShownNumber[]; lists: ShownList[] } {
  const rows = parseCsv(csv);
  for (const row of rows)
    if (row.data_mode !== "live" || row.store_id !== store || row.from !== window.from || row.to !== window.to)
      throw new Error(`${report.name}: the export is not live data for the store and dates asked for`);
  for (const column of Object.keys(report.claims))
    if (rows.some((row) => row[column] === undefined))
      throw new Error(`${report.name}: the export has no ${column} column`);
  const shown: (Window & { row?: Record<string, string> })[] = rows.flatMap((row) => {
    if (row.row_type === "total") return [{ ...window, row }];
    if (row.row_type !== "period") return [];
    if (!row.period_from || !row.period_to) throw new Error(`${report.name}: a period row has no dates`);
    return [{ from: row.period_from, to: row.period_to, row }];
  });
  const { split, of = () => null } = report;
  const owed = [
    ...(report.noTotal ? [] : [window]),
    ...(report.daily ? datesInRange(window).map((date) => ({ from: date, to: date })) : []),
  ];
  const where: Record<string, string> = channel === null ? {} : { sm_channel: channel };
  const absent = owed.filter((due) => !shown.some((item) => item.from === due.from && item.to === due.to));
  const claims = Object.entries(report.claims).flatMap(([column, claim]) =>
    claim === null
      ? []
      : [
          {
            column,
            output: `${report.name}.${column}`,
            ...(typeof claim === "string" ? { metric: claim } : { ratio: claim }),
          },
        ],
  );
  const valueOf = (row: Record<string, string> | undefined, column: string) => row?.[column] || null;
  return {
    numbers: [...shown, ...absent].flatMap(({ from, to, row }: (typeof shown)[number]) =>
      claims.map(({ column, ...claim }) => ({ ...claim, from, to, where, value: valueOf(row, column) })),
    ),
    lists: split
      ? claims.map(({ column, ...claim }) => ({
          ...claim,
          ...window,
          where,
          ...split,
          rows: rows.flatMap((row) => {
            const group = of(row);
            return group ? [{ of: group, value: valueOf(row, column) }] : [];
          }),
        }))
      : [],
  };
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
    { output: "/paid-marketing totals, trend and spend breakdown", reason: "the page's export holds campaigns only" },
    { output: "/performance by platform", reason: "the export holds one platform at a time" },
  ];
}
