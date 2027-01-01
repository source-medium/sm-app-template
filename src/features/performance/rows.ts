import { datesInRange } from "@/lib/filters";
import { periodStart } from "@/lib/time-grain";
import { z } from "zod";
import { appConfig } from "@/app.config";
import { deliveredOnly } from "@/lib/data/channel-sql";
import { bq } from "@/lib/data/decode";
import type { Replaceable, WorkspaceStatus } from "@/lib/data/workspace-metrics";
import { SUMMARY_CATALOG_METRICS, SUMMARY_CATALOG_RATIOS } from "@/lib/summary-measures";

export const BUSINESS_RELATION = "rpt_executive_summary_daily";
export const PLATFORM_RELATION = "rpt_ad_performance_daily";
const MAX_BUSINESS_ROWS = appConfig.summaryMaxDays + 1;
export const BUSINESS_FIELDS = {
  gross: "order_gross_revenue",
  discounts: "order_discounts",
  demand: "order_gross_revenue_after_discounts",
  refunds: "order_refunds",
  revenue: "order_net_revenue",
  spend: "ad_spend",
  first_revenue: "new_customer_order_net_revenue",
  repeat_revenue: "repeat_customer_order_net_revenue",
  orders: "order_count",
  first_orders: "new_customer_order_count",
  repeat_orders: "repeat_customer_order_count",
  sessions: "website_sessions",
} as const;
export const PLATFORM_FIELDS = {
  spend: "ad_spend",
  impressions: "ad_impressions",
  clicks: "ad_clicks",
  conversions: "ad_platform_reported_conversions",
  revenue: "ad_platform_reported_revenue",
  delivered_spend: deliveredOnly("ad_spend"),
  delivered_conversions: deliveredOnly("ad_platform_reported_conversions"),
} as const;
const period = { period_date: bq.date().nullable(), is_total: bq.bool() };
export const BusinessRow = z.object({
  ...period,
  gross: bq.numeric().nullable(),
  discounts: bq.numeric().nullable(),
  demand: bq.numeric().nullable(),
  refunds: bq.numeric().nullable(),
  revenue: bq.numeric().nullable(),
  spend: bq.numeric().nullable(),
  first_revenue: bq.numeric().nullable(),
  repeat_revenue: bq.numeric().nullable(),
  orders: bq.float64().nullable(),
  first_orders: bq.float64().nullable(),
  repeat_orders: bq.float64().nullable(),
  sessions: bq.int64().nullable(),
});
export const PlatformRow = z.object({
  ...period,
  platform: bq.string().nullable(),
  combined: bq.bool(),
  spend: bq.numeric().nullable(),
  impressions: bq.int64().nullable(),
  clicks: bq.int64().nullable(),
  conversions: bq.float64().nullable(),
  revenue: bq.float64().nullable(),
  delivered_spend: bq.numeric().nullable(),
  delivered_conversions: bq.float64().nullable(),
});
export type BusinessRecord = Omit<z.output<typeof BusinessRow>, "sessions"> & {
  /** Exact INT64 from the summary; a workspace's sessions are a number and need not be whole. */
  sessions: bigint | number | null;
  /** A workspace's own MER for the period; absent unless the workspace replaces it. */
  mer?: number | null;
  /** A workspace's own New customer MER for the period; absent unless the workspace replaces it. */
  new_customer_mer?: number | null;
  /** A workspace's own customer acquisition cost for the period; absent unless the workspace replaces it. */
  cac?: number | null;
  /** A workspace's own new customer % of orders for the period; absent unless the workspace replaces it. */
  new_customer_share?: number | null;
  /** A workspace's own average order value for the period; absent unless the workspace replaces it. */
  average?: number | null;
  /** A workspace's own conversion rate for the period (SUMMARY_CATALOG_RATIOS); absent unless the workspace replaces it. */
  conversion_rate?: number | null;
  workspace?: WorkspaceStatus;
  /** With workspace definitions: the summary's own row, and the numbers whose definition could not answer. */
  standard?: { fields: BusinessField[]; row: z.output<typeof BusinessRow> };
};

/** The catalog metric each business number is. A workspace that replaces one changes it here, and ratios follow. */
export const BUSINESS_WORKSPACE = {
  gross: { metric: SUMMARY_CATALOG_METRICS.order_gross_revenue, label: "Gross revenue", kind: "money" },
  discounts: { metric: SUMMARY_CATALOG_METRICS.order_discounts, label: "Discounts", kind: "money" },
  demand: {
    metric: SUMMARY_CATALOG_METRICS.order_gross_revenue_after_discounts,
    label: "Revenue before refunds",
    kind: "money",
  },
  refunds: { metric: SUMMARY_CATALOG_METRICS.order_refunds, label: "Refunds", kind: "money" },
  revenue: { metric: SUMMARY_CATALOG_METRICS.order_net_revenue, label: "Net revenue", kind: "money" },
  spend: { metric: SUMMARY_CATALOG_METRICS.ad_spend, label: "Ad spend", kind: "money" },
  orders: { metric: SUMMARY_CATALOG_METRICS.order_count, label: "Orders", kind: "number" },
  first_revenue: {
    metric: SUMMARY_CATALOG_METRICS.new_customer_order_net_revenue,
    label: "New purchase revenue",
    kind: "money",
  },
  repeat_revenue: {
    metric: SUMMARY_CATALOG_METRICS.repeat_customer_order_net_revenue,
    label: "Repeat purchase revenue",
    kind: "money",
  },
  first_orders: {
    metric: SUMMARY_CATALOG_METRICS.new_customer_order_count,
    label: "New purchase orders",
    kind: "number",
  },
  repeat_orders: {
    metric: SUMMARY_CATALOG_METRICS.repeat_customer_order_count,
    label: "Repeat purchase orders",
    kind: "number",
  },
  sessions: { metric: SUMMARY_CATALOG_METRICS.website_sessions, label: "Sessions", kind: "integer" },
  mer: { metric: SUMMARY_CATALOG_RATIOS.mer, label: "MER", kind: "number", otherwise: "ratio" },
  new_customer_mer: {
    metric: SUMMARY_CATALOG_RATIOS.new_customer_mer,
    label: "New customer MER",
    kind: "number",
    otherwise: "ratio",
  },
  cac: { metric: SUMMARY_CATALOG_RATIOS.cac, label: "CAC", kind: "number", otherwise: "ratio" },
  new_customer_share: {
    metric: SUMMARY_CATALOG_RATIOS.new_customer_share,
    label: "New customer % of orders",
    kind: "number",
    otherwise: "ratio",
  },
  average: { metric: SUMMARY_CATALOG_RATIOS.average, label: "Average order value", kind: "number", otherwise: "ratio" },
  conversion_rate: {
    metric: SUMMARY_CATALOG_RATIOS.conversion_rate,
    label: "Conversion rate",
    kind: "number",
    otherwise: "hidden",
  },
} as const satisfies Partial<Record<keyof BusinessRecord, Replaceable>>;
export type BusinessField = keyof typeof BUSINESS_WORKSPACE;

/** The business numbers a load read from the workspace, or left unknown after a failed read. */
export function workspaceFields(status: WorkspaceStatus | undefined): Set<BusinessField> {
  return new Set(
    (Object.keys(BUSINESS_WORKSPACE) as BusinessField[]).filter((field) =>
      status?.some((item) => item.metric === BUSINESS_WORKSPACE[field].metric && item.state !== "standard"),
    ),
  );
}

/** Platform rows split ad metrics by platform, which a workspace definition cannot; they keep standard ones. */
export const PLATFORM_STANDARD = [
  { metric: "total_ad_spend", label: "Ad spend", kind: "money" },
  { metric: "total_ad_impressions", label: "Impressions", kind: "number" },
  { metric: "total_ad_clicks", label: "Clicks", kind: "number" },
  { metric: "platform_reported_conversions", label: "Conversions", kind: "number" },
  { metric: "platform_reported_revenue", label: "Platform revenue", kind: "number" },
] as const satisfies readonly Replaceable[];
export type PlatformRecord = z.output<typeof PlatformRow>;

/** The records the platform detail shows: one platform's rows, or the combined rows for "". */
export function scopePlatformRecords(records: PlatformRecord[], platform: string): PlatformRecord[] {
  return records.filter((row) => (platform === "" ? row.combined : !row.combined && row.platform === platform));
}

/** Bound each grain's aggregate result, including its full-selection total. */
export function performanceRowLimit(
  range: import("@/lib/filters").DateRange,
  grain: import("@/lib/time-grain").TimeGrain,
): number {
  const periods = new Set(datesInRange(range).map((date) => periodStart(date, grain))).size;
  return Math.min(MAX_BUSINESS_ROWS, periods + 1);
}
