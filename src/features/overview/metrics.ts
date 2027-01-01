import type { Definitions, Replaceable, WorkspaceStatus } from "@/lib/data/workspace-metrics";
import { SUMMARY_CATALOG_METRICS, SUMMARY_CATALOG_RATIOS } from "@/lib/summary-measures";
import type { OverviewMeasureKey } from "./measures";
import type { OverviewField } from "./queries";
import type { MetricBinding } from "@/lib/metric-binding";
import { REVIEWED_METRICS, reviewedMetric } from "@/lib/reviewed-metrics";
import { summaryMeasure } from "@/lib/data/channel-sql";
import { OVERVIEW_RELATION, ratioInputs } from "./rows";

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
    label: "Average order value",
    canonical: reviewedMetric("average_order_value_net_summary"),
    calculation: `SUM(${summaryMeasure("order_net_revenue")}) / SUM(${summaryMeasure("order_count")})`,
    numerator: "Summary net revenue",
    denominator: "Summary orders",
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

/** The catalog metric each Overview number is. A workspace that replaces one changes it here, and ratios follow. */
export const OVERVIEW_WORKSPACE = {
  netRevenue: { metric: SUMMARY_CATALOG_METRICS.order_net_revenue, label: "Net revenue", kind: "money" },
  orders: { metric: SUMMARY_CATALOG_METRICS.order_count, label: "Orders", kind: "number" },
  adSpend: { metric: SUMMARY_CATALOG_METRICS.ad_spend, label: "Ad spend", kind: "money" },
  sessions: { metric: SUMMARY_CATALOG_METRICS.website_sessions, label: "Website sessions", kind: "integer" },
  mer: { metric: SUMMARY_CATALOG_RATIOS.mer, label: "Marketing efficiency (MER)", kind: "number", otherwise: "ratio" },
  average: { metric: SUMMARY_CATALOG_RATIOS.average, label: "Average order value", kind: "number", otherwise: "ratio" },
  conversionRate: {
    metric: SUMMARY_CATALOG_RATIOS.conversion_rate,
    label: "Conversion rate",
    kind: "number",
    otherwise: "hidden",
  },
} as const satisfies Record<OverviewField, Replaceable>;

/** Sections that split standard numbers. They keep standard definitions and name the workspace ones they leave out. */
export const OVERVIEW_STANDARD_SECTIONS = {
  revenue: [
    { metric: SUMMARY_CATALOG_METRICS.order_gross_revenue, label: "Gross revenue", kind: "money" },
    { metric: SUMMARY_CATALOG_METRICS.order_discounts, label: "Discounts", kind: "money" },
    { metric: SUMMARY_CATALOG_METRICS.order_refunds, label: "Refunds", kind: "money" },
    { metric: SUMMARY_CATALOG_METRICS.order_net_revenue, label: "Net revenue", kind: "money" },
  ],
  purchases: [
    { metric: SUMMARY_CATALOG_METRICS.order_net_revenue, label: "Net revenue", kind: "money" },
    { metric: SUMMARY_CATALOG_METRICS.order_count, label: "Orders", kind: "number" },
    { metric: SUMMARY_CATALOG_METRICS.new_customer_order_count, label: "New-customer orders", kind: "number" },
    { metric: SUMMARY_CATALOG_METRICS.repeat_customer_order_count, label: "Repeat-customer orders", kind: "number" },
    { metric: SUMMARY_CATALOG_METRICS.new_customer_order_net_revenue, label: "New-customer revenue", kind: "money" },
    {
      metric: SUMMARY_CATALOG_METRICS.repeat_customer_order_net_revenue,
      label: "Repeat-customer revenue",
      kind: "money",
    },
    { metric: SUMMARY_CATALOG_METRICS.ad_spend, label: "Ad spend", kind: "money" },
    { metric: SUMMARY_CATALOG_RATIOS.new_customer_mer, label: "New customer MER", kind: "number" },
    { metric: SUMMARY_CATALOG_RATIOS.cac, label: "Customer acquisition cost", kind: "number" },
    { metric: SUMMARY_CATALOG_RATIOS.new_customer_share, label: "New customer % of orders", kind: "number" },
  ],
} as const satisfies Record<string, readonly Replaceable[]>;

export type OverviewRevisions = Partial<Record<OverviewField, number>>;

/** Before a load: the revision of each Overview number the context says the workspace replaces. */
export function contextRevisions(definitions: Definitions | undefined): OverviewRevisions {
  return Object.fromEntries(
    (Object.entries(OVERVIEW_WORKSPACE) as [OverviewField, Replaceable][]).flatMap(([field, item]) =>
      definitions?.[item.metric] ? [[field, definitions[item.metric]]] : [],
    ),
  );
}

/** After a load: the revision of each number read from the workspace (or unknown after a failed read). */
export function loadedRevisions(status: WorkspaceStatus | undefined): OverviewRevisions {
  return Object.fromEntries(
    (Object.entries(OVERVIEW_WORKSPACE) as [OverviewField, Replaceable][]).flatMap(([field, item]) => {
      const entry = status?.find((candidate) => candidate.metric === item.metric && candidate.state !== "standard");
      return entry ? [[field, entry.revision]] : [];
    }),
  );
}

/** The number each measure shows. A ratio's is the workspace's own, or absent when the page divides its inputs. */
export const MEASURE_FIELD: Record<OverviewMeasureKey, OverviewField> = {
  revenue: "netRevenue",
  orders: "orders",
  average: "average",
  spend: "adSpend",
  mer: "mer",
  sessions: "sessions",
  conversion_rate: "conversionRate",
};

/**
 * The definitions on screen. A replaced number has a published revision, not
 * a canonical dbt identity; a ratio with a replaced input names it and is no
 * longer the standard catalog metric.
 */
export function overviewMetrics(
  revisions: OverviewRevisions = {},
  standard?: readonly OverviewField[],
): readonly MetricBinding[] {
  if (Object.keys(revisions).length === 0) return overviewBindings;
  const workspace = (id: string, field: OverviewField, format: MetricBinding["format"]): MetricBinding => ({
    id,
    label: OVERVIEW_WORKSPACE[field].label,
    format,
    calculation: `Workspace definition v${revisions[field]} of ${OVERVIEW_WORKSPACE[field].metric}, managed in Data Catalog → Metrics`,
    source: "Workspace metrics",
    fields: [OVERVIEW_WORKSPACE[field].metric],
    population: "The selected store and sales channels, as the workspace definition reads them.",
    grain: "Calculated independently for each day, summary period and full selection.",
    dateBasis: "The reporting date in the published workspace definition.",
    attribution: "Workspace definition over confirmed history.",
  });
  const metrics: MetricBinding[] = overviewBindings.map((item: MetricBinding & { id: OverviewMeasureKey }) => {
    const own = MEASURE_FIELD[item.id];
    if (revisions[own]) return workspace(item.id, own, item.format);
    const inputs = ratioInputs(item.id, standard).filter((field) => revisions[field]);
    if (inputs.length === 0) return item;
    const { canonical: _standard, ...rest } = item;
    return {
      ...rest,
      calculation: `${item.calculation}, with the workspace ${inputs
        .map((field) => `${OVERVIEW_WORKSPACE[field].label} v${revisions[field]}`)
        .join(" and ")}`,
    };
  });
  if (revisions.conversionRate) metrics.push(workspace("conversion_rate", "conversionRate", "percent"));
  return metrics;
}
