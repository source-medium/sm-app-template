import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { MAX_STORES } from "@/lib/data/store-roster.server";
import { decodeRows } from "@/lib/data/decode";
import { WarehouseError } from "@/lib/data/warehouse-error";
import type { Workspace, WorkspaceStatus } from "@/lib/data/workspace-metrics";
import { periodFields, PERIOD_PREFIXES, periodParams, periodSql } from "@/lib/data/period-sql";
import { summaryMeasure } from "@/lib/data/channel-sql";
import type { DateRange } from "@/lib/filters";
import { STORES_RELATION, StoreStartRow, StoreSummaryRow, StoreRevenueRow, type StoreSummary } from "./rows";
import { readHistory } from "@/lib/data/data-start.server";
import { CACHE_POLICY } from "@/lib/data/query-cache";
import type { BaselineRanges } from "@/lib/comparison";

async function storeRevenue(workspace: Workspace, revision: number, stores: string[], ranges: (DateRange | null)[]) {
  const key = "workspace_net_revenue";
  const status: WorkspaceStatus = { revisions: { [key]: revision }, unavailable: [] };
  const periods = await Promise.all(
    ranges.map(async (range) => {
      if (!range) return null;
      try {
        const result = await workspace.read({
          key,
          revision,
          stores,
          grain: "store",
          start: range.from,
          end: range.to,
        });
        const rows = decodeRows(StoreRevenueRow, result.rows, key);
        const map = new Map(rows.map((row) => [row.sm_store_id, row]));
        if (result.truncated || map.size !== rows.length || rows.some((row) => !stores.includes(row.sm_store_id)))
          throw WarehouseError.incompatible(key, "sm_store_id");
        return map;
      } catch (error) {
        if (!(error instanceof WarehouseError)) throw error;
        status.unavailable = [key];
        return null;
      }
    }),
  );
  return {
    status,
    apply(rows: StoreSummary[]) {
      const base = new Map(rows.map((row) => [row.sm_store_id, row]));
      return stores.flatMap((id) => {
        const summary = base.get(id);
        if (!summary && !periods.some((period) => period?.has(id))) return [];
        const row: StoreSummary = summary ?? {
          sm_store_id: id,
          ...periodFields(["spend", "orders", "revenue", "latest_date"], null),
        };
        PERIOD_PREFIXES.forEach((prefix, i) => {
          const period = periods[i];
          const value = period?.get(id);
          row[`${prefix}revenue`] = value?.workspace_net_revenue ?? null;
          // Revenue's coverage replaces the summary's only when its read succeeded.
          if (period) row[`${prefix}latest_date`] = value?.latest_date ?? null;
        });
        return [row];
      });
    },
  };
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
  const revision = warehouse.workspace?.defaults.workspace_net_revenue;
  const custom =
    warehouse.workspace && revision ? storeRevenue(warehouse.workspace, revision, ids, [range, ...baselines]) : null;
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
  const [revenue, result] = await Promise.all([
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
    workspace: revenue?.status,
    rows: revenue ? revenue.apply(rows) : rows,
    starts: await starts,
  };
}
