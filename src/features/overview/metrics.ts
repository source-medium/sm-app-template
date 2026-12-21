import type { Defaults } from "@/lib/data/workspace-metrics";
import type { MetricBinding } from "@/lib/metric-binding";
import { REVIEWED_METRICS, reviewedMetric } from "@/lib/reviewed-metrics";
import { summaryMeasure } from "@/lib/data/channel-sql";
import { OVERVIEW_RELATION } from "./rows";

const base = {
  source: OVERVIEW_RELATION,
  reviewedDependencies: REVIEWED_METRICS,
  population:
    "Published Executive Summary rows for the selected store, dates and sales channels. Revenue and order measures count SourceMedium's valid sales channels; spend and sessions count every row.",
  grain: "Selected period, aggregated from daily channel/sub-channel rows",
  dateBasis: "Published summary date in the store's reporting timezone",
  attribution: "Summary reporting; marketing efficiency is not platform-attributed ROAS.",
  limitations: [
    "Definition equivalence does not prove live numerical reconciliation.",
    "Pipeline freshness and selected-period completeness are unknown.",
  ],
};
export const overviewBindings = [
  {
    ...base,
    id: "revenue",
    label: "Net revenue",
    canonical: reviewedMetric("order_net_revenue_summary"),
    calculation: `SUM(${summaryMeasure("order_net_revenue")})`,
    fields: ["order_net_revenue"],
    format: "currency",
  },
  {
    ...base,
    id: "orders",
    label: "Orders",
    canonical: reviewedMetric("order_count_summary"),
    calculation: `SUM(${summaryMeasure("order_count")})`,
    fields: ["order_count"],
    format: "count",
  },
  {
    ...base,
    id: "spend",
    label: "Ad spend",
    canonical: reviewedMetric("total_ad_spend_summary"),
    calculation: "SUM(ad_spend)",
    fields: ["ad_spend"],
    format: "currency",
  },
  {
    ...base,
    id: "mer",
    label: "Marketing efficiency (MER)",
    canonical: reviewedMetric("marketing_efficiency_ratio_summary"),
    calculation: `SUM(${summaryMeasure("order_net_revenue")}) / SUM(ad_spend)`,
    numerator: "Summary net revenue",
    denominator: "Summary ad spend",
    fields: ["order_net_revenue", "ad_spend"],
    format: "ratio",
  },
  {
    ...base,
    id: "average",
    label: "Revenue per order",
    calculation: `SUM(${summaryMeasure("order_net_revenue")}) / SUM(${summaryMeasure("order_count")})`,
    numerator: "Summary net revenue",
    denominator: "Orders, not valid-order count",
    fields: ["order_net_revenue", "order_count"],
    format: "currency",
  },
  {
    ...base,
    id: "sessions",
    label: "Website sessions",
    canonical: reviewedMetric("website_sessions_summary"),
    calculation: "SUM(website_sessions)",
    fields: ["website_sessions"],
    format: "count",
  },
] as const satisfies readonly MetricBinding[];

// Workspace totals have a published revision, not a canonical dbt identity.
export function overviewMetrics(revisions?: Defaults): readonly MetricBinding[] {
  if (!revisions) return overviewBindings;
  const binding = (id: string, label: string, key: keyof Defaults, format: MetricBinding["format"]): MetricBinding => ({
    id,
    label,
    format,
    calculation: `Workspace definition for ${label} (v${revisions[key]}), managed in Data Catalog → Metrics`,
    source: "Workspace metrics",
    fields: [key],
    population: "All channels for the selected store.",
    grain: "Calculated independently for each day, summary period and full selection.",
    dateBasis: "The reporting date in the published workspace definition.",
    attribution: "Workspace definition for historical data.",
  });
  const metrics: MetricBinding[] = overviewBindings.map((item) =>
    item.id === "revenue" && revisions.workspace_net_revenue
      ? binding("revenue", "Net revenue", "workspace_net_revenue", "currency")
      : item,
  );
  if (revisions.workspace_cvr) metrics.push(binding("commerce_cvr", "Commerce CVR", "workspace_cvr", "percent"));
  return metrics;
}
