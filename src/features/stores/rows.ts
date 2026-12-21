import { z } from "zod";
import { bq } from "@/lib/data/decode";
import { DATA_START_RELATION, DataStartRow, periodCoverageFields, periodFields } from "@/lib/data/period-sql";
import type { Replaceable } from "@/lib/data/workspace-metrics";
import { SUMMARY_CATALOG_METRICS } from "@/lib/summary-measures";

export const STORES_RELATION = DATA_START_RELATION;
export const StoreSummaryRow = z.object({
  sm_store_id: bq.string(),
  ...periodFields(["revenue", "spend"], bq.numeric().nullable()),
  ...periodFields(["orders"], bq.float64().nullable()),
  ...periodCoverageFields,
});
export type StoreSummary = z.infer<typeof StoreSummaryRow>;
/** A store's first date with summary rows, for ComparisonPlan.dataStart. */
export const StoreStartRow = DataStartRow.extend({ sm_store_id: bq.string() });

/** The catalog metric each store number is. A workspace that replaces one changes it for every store. */
export const STORES_WORKSPACE = {
  revenue: { metric: SUMMARY_CATALOG_METRICS.order_net_revenue, label: "Net revenue", kind: "money" },
  orders: { metric: SUMMARY_CATALOG_METRICS.order_count, label: "Orders", kind: "number" },
  spend: { metric: SUMMARY_CATALOG_METRICS.ad_spend, label: "Ad spend", kind: "money" },
} as const satisfies Record<string, Replaceable>;
