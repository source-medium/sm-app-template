import { ratio } from "@/lib/data/decimal";

/**
 * Canonical Executive Summary columns used by the app. Order measures count
 * valid sales channels; spend and traffic count every row. New measures must
 * declare their scope before a summary query can use them.
 */
export const SUMMARY_MEASURE_SCOPES = {
  order_gross_revenue: "sales",
  order_discounts: "sales",
  order_gross_revenue_after_discounts: "sales",
  order_refunds: "sales",
  order_net_revenue: "sales",
  order_count: "sales",
  new_customer_order_net_revenue: "sales",
  new_customer_order_count: "sales",
  repeat_customer_order_net_revenue: "sales",
  repeat_customer_order_count: "sales",
  ad_spend: "all",
  website_sessions: "all",
  ad_clicks: "all",
} as const;

export type SummaryMeasure = keyof typeof SUMMARY_MEASURE_SCOPES;

/**
 * The catalog metric (dim_semantic_metric_catalog, dashboard-metrics-v1) each summary measure is, summed in its
 * scope. A workspace can replace one in Data Catalog → Metrics, and hosted dashboards then read it from SourceMedium.
 * A measure the catalog does not define, such as ad clicks here, cannot be replaced.
 */
export const SUMMARY_CATALOG_METRICS = {
  order_gross_revenue: "order_gross_revenue_summary",
  order_discounts: "order_discounts_summary",
  order_gross_revenue_after_discounts: "order_gross_revenue_after_discounts_summary",
  order_refunds: "order_refunds_summary",
  order_net_revenue: "order_net_revenue_summary",
  order_count: "order_count_summary",
  new_customer_order_net_revenue: "new_customer_order_net_revenue_summary",
  repeat_customer_order_net_revenue: "repeat_customer_order_net_revenue_summary",
  new_customer_order_count: "new_customer_order_count_summary",
  repeat_customer_order_count: "repeat_customer_order_count_summary",
  ad_spend: "total_ad_spend_summary",
  website_sessions: "website_sessions_summary",
} as const satisfies Partial<Record<SummaryMeasure, string>>;

/** Catalog ratios a workspace can replace on the dashboards. */
export const SUMMARY_CATALOG_RATIOS = {
  /** Net revenue / ad spend. The dashboards compute it, so replacing an input also changes it. */
  mer: "marketing_efficiency_ratio_summary",
  /** New customers' net revenue / all ad spend. Computed and replaced as MER is. */
  new_customer_mer: "marketing_efficiency_ratio_new_customers_summary",
  /** All ad spend / new-customer orders (CAC). Computed and replaced as MER is. */
  cac: "customer_acquisition_cost_summary",
  /** New-customer orders / new- and repeat-customer orders. Computed and replaced as MER is. */
  new_customer_share: "new_customer_order_share_summary",
  /** Net revenue / orders. Computed and replaced as MER is. */
  average: "average_order_value_net_summary",
  /**
   * Orders shoppers placed / website sessions. Subscription renewals are not counted, so it is not `order_count` /
   * `website_sessions`, and the dashboards show it only from a workspace's own definition. Not ad conversions per click.
   */
  conversion_rate: "session_conversion_rate_summary",
} as const;

/**
 * New customers' part of the orders placed by a new or a repeat customer. An order whose customer the store does not
 * know is in neither, so this is not a share of `order_count`.
 */
export function newCustomerShare(first: number | null, repeat: number | null): number | null {
  return first === null || repeat === null ? null : ratio(first, first + repeat);
}

/** Sample rows also contain dimensions, which are not measures. */
export function isSummaryOrderMeasure(column: string): boolean {
  return Object.hasOwn(SUMMARY_MEASURE_SCOPES, column) && SUMMARY_MEASURE_SCOPES[column as SummaryMeasure] === "sales";
}
