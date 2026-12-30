import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { MAX_STORES } from "@/lib/data/store-roster.server";
import { decodeRows } from "@/lib/data/decode";
import { earliest, workspaceStores } from "@/lib/data/workspace-metrics";
import { periodFields, PERIOD_PREFIXES, periodParams, periodSql } from "@/lib/data/period-sql";
import { summaryMeasure } from "@/lib/data/channel-sql";
import type { DateRange } from "@/lib/filters";
import { STORES_RELATION, STORES_WORKSPACE, StoreStartRow, StoreSummaryRow, type StoreSummary } from "./rows";
import { readHistory } from "@/lib/data/data-start.server";
import { CACHE_POLICY } from "@/lib/data/query-cache";
import type { BaselineRanges } from "@/lib/comparison";

/**
 * The roster's rows with every replaced number read from the workspace for
 * each period. A store's period is complete through the earliest last date
 * among the numbers it shows: the summary's for standard ones and the
 * workspace read's for replaced ones. A failed read leaves the number unknown
 * and the summary's date standing.
 */
function applyStoresWorkspace(
  rows: StoreSummary[],
  stores: string[],
  workspace: NonNullable<Awaited<ReturnType<typeof workspaceStores<keyof typeof STORES_WORKSPACE>>>>,
): StoreSummary[] {
  const base = new Map(rows.map((row) => [row.sm_store_id, row]));
  const standard = Object.keys(STORES_WORKSPACE).filter(
    (field) => !workspace.replaced.includes(field as keyof typeof STORES_WORKSPACE),
  );
  return stores.flatMap((id) => {
    const summary = base.get(id);
    const found = workspace.periods.some((period) =>
      Object.values(period?.get(id)?.dates ?? {}).some((date) => date != null),
    );
    if (!summary && !found) return [];
    const row: StoreSummary = summary
      ? { ...summary }
      : { sm_store_id: id, ...periodFields(["spend", "orders", "revenue", "latest_date"], null) };
    PERIOD_PREFIXES.forEach((prefix, index) => {
      const period = workspace.periods[index]?.get(id);
      if (!period) return;
      const dates = Object.values(period.dates);
      const present = summary?.[`${prefix}latest_date`] != null || dates.some((date) => date != null);
      for (const field of workspace.replaced)
        row[`${prefix}${field}`] = (present ? period.values[field] : null) as never;
      if (dates.length === 0) return;
      // A store with no summary rows has no standard coverage to hold the date back.
      const summaryDate = summary && standard.length ? [summary[`${prefix}latest_date`]] : [];
      row[`${prefix}latest_date`] = earliest([...dates, ...summaryDate]);
    });
    return [row];
  });
}

/** One bounded query for the canonical roster, not one job per store. Never accepts browser-supplied IDs. */
export async function queryStoreComparison(range: DateRange, baselines: BaselineRanges) {
  const access = await requireViewer({ live: true });
  if (access.storeId !== null) throw new StoreAccessError();
  const stores = await loadStores();
  if (!stores.length) return { stores, rows: [], starts: [], workspace: undefined };
  const { warehouse } = access;
  const period = periodSql("date");
  const ids = stores.map((store) => store.id);
  const custom = workspaceStores(warehouse.workspace, STORES_WORKSPACE, ids, [range, ...baselines]);
  const storeIds = {
    name: "store_ids",
    type: "STRING" as const,
    value: JSON.stringify(ids),
  };
  // Each store's first date with rows, for ComparisonPlan.dataStart. It reads one column across each
  // store's history, so it is its own query, cached whatever dates are selected.
  const starts = baselines.some(Boolean)
    ? readHistory(async (signal) => {
        const result = await warehouse.query(
          {
            name: "store_data_starts",
            cache: CACHE_POLICY.aggregate,
            maxRows: MAX_STORES,
            sql: `SELECT sm_store_id, MIN(date) AS data_start
      FROM ${warehouse.table(STORES_RELATION)}
      WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids))
      GROUP BY sm_store_id`,
            params: [storeIds],
          },
          { signal },
        );
        // A bad first date leaves only that store's history unknown.
        return result.rows.flatMap((row) => {
          const parsed = StoreStartRow.safeParse(row);
          return parsed.success ? [parsed.data] : [];
        });
      }).catch(() => [])
    : [];
  const [workspace, result] = await Promise.all([
    custom,
    warehouse.query({
      name: "store_comparison",
      cache: CACHE_POLICY.aggregate,
      maxRows: MAX_STORES,
      sql: `SELECT sm_store_id,
        ${period.sum(summaryMeasure("order_net_revenue"), "revenue")},
        ${period.sum(summaryMeasure("order_count"), "orders")},
        ${period.sum(summaryMeasure("ad_spend"), "spend")},
        ${period.latestDates}
      FROM ${warehouse.table(STORES_RELATION)}
      WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids)) AND ${period.rows}
      GROUP BY sm_store_id
      ORDER BY sm_store_id`,
      params: [storeIds, ...periodParams(range, baselines[0], baselines[1])],
    }),
  ]);
  const rows = decodeRows(StoreSummaryRow, result.rows, STORES_RELATION);
  return {
    stores,
    workspace: workspace?.status,
    rows: workspace ? applyStoresWorkspace(rows, ids, workspace) : rows,
    starts: await starts,
  };
}
