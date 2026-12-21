import { overlayDates, overlayTotal, workspaceSeries } from "@/lib/data/workspace-metrics";
import { AD_PLATFORM_SQL, SALES_CHANNEL_PREDICATE, summaryMeasure } from "@/lib/data/channel-sql";
import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import { bq, decodeRows } from "@/lib/data/decode";
import { z } from "zod";
import type { ChannelSource, PerformanceFilters } from "./queries";
import { CACHE_POLICY } from "@/lib/data/query-cache";
import {
  BUSINESS_FIELDS,
  BUSINESS_RELATION,
  BusinessRow,
  BUSINESS_WORKSPACE,
  type BusinessRecord,
  performanceRowLimit,
  PLATFORM_FIELDS,
  PLATFORM_RELATION,
  PlatformRow,
} from "./rows";
import { GRAIN_SQL } from "@/lib/time-grain";

function params(filters: PerformanceFilters) {
  return [
    { name: "store_id", type: "STRING" as const, value: filters.storeId },
    { name: "start_date", type: "DATE" as const, value: filters.range.from },
    { name: "end_date", type: "DATE" as const, value: filters.range.to },
    { name: "channel", type: "STRING" as const, value: filters.channel ?? "" },
  ];
}
export async function queryBusiness(filters: PerformanceFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const [result, workspace] = await Promise.all([
    warehouse.query({
      name: "performance_business",
      cache: CACHE_POLICY.aggregate,
      maxRows: performanceRowLimit(filters.range, filters.grain),
      sql: `WITH scoped AS (
      SELECT DATE_TRUNC(date, ${GRAIN_SQL[filters.grain]}) AS period_date,
        ${Object.entries(BUSINESS_FIELDS)
          .map(([alias, field]) => `${summaryMeasure(field)} AS ${alias}`)
          .join(",\n")}
      FROM ${warehouse.table(BUSINESS_RELATION)}
      WHERE sm_store_id = @store_id AND date BETWEEN @start_date AND @end_date
        AND ${SALES_CHANNEL_PREDICATE}
    ) SELECT period_date, GROUPING(period_date) = 1 AS is_total,
      ${Object.keys(BUSINESS_FIELDS)
        .map((alias) => `SUM(${alias}) AS ${alias}`)
        .join(",\n")}
    FROM scoped GROUP BY GROUPING SETS ((period_date), ())
    ORDER BY is_total, period_date DESC`,
      params: params(filters),
    }),
    workspaceSeries(warehouse.workspace, BUSINESS_WORKSPACE, filters),
  ]);
  const rows = decodeRows(BusinessRow, result.rows, BUSINESS_RELATION);
  if (!workspace) return rows;
  // Replaced numbers come from the workspace for each period and the whole selection; ratios follow them.
  const blank = Object.fromEntries(Object.keys(BUSINESS_FIELDS).map((key) => [key, null]));
  const merge = (
    row: (typeof rows)[number] | undefined,
    period_date: string | null,
    values: object,
  ): BusinessRecord => {
    const base = row ?? BusinessRow.parse({ ...blank, period_date, is_total: period_date === null ? "true" : "false" });
    return {
      ...base,
      ...values,
      workspace: workspace.status,
      ...(workspace.standard.length ? { standard: { fields: workspace.standard, row: base } } : {}),
    };
  };
  const periods = overlayDates(
    workspace,
    new Map(rows.flatMap((row) => (row.period_date ? [[row.period_date, row] as const] : []))),
    workspace.periods,
    merge,
  );
  return [
    ...periods.reverse(),
    merge(
      rows.find((row) => row.is_total),
      null,
      overlayTotal(workspace, rows.length > 0),
    ),
  ];
}
export async function queryPlatforms(filters: PerformanceFilters) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const result = await warehouse.query({
    name: "performance_platforms",
    cache: CACHE_POLICY.aggregate,
    // Up to 25 platforms plus the combined group, each with period rows and a total.
    maxRows: performanceRowLimit(filters.range, filters.grain) * 26,
    sql: `WITH scoped AS (
      SELECT DATE_TRUNC(date, ${GRAIN_SQL[filters.grain]}) AS period_date,
        ${AD_PLATFORM_SQL} AS platform,
        ${Object.entries(PLATFORM_FIELDS)
          .map(([alias, field]) => `${field} AS ${alias}`)
          .join(",\n")}
      FROM ${warehouse.table(PLATFORM_RELATION)}
      WHERE sm_store_id = @store_id AND date BETWEEN @start_date AND @end_date
        AND ${SALES_CHANNEL_PREDICATE}
    ) SELECT period_date, GROUPING(period_date) = 1 AS is_total,
      platform, GROUPING(platform) = 1 AS combined,
      ${Object.keys(PLATFORM_FIELDS)
        .map((alias) => `SUM(${alias}) AS ${alias}`)
        .join(",\n")}
    FROM scoped GROUP BY GROUPING SETS ((period_date, platform), (period_date), (platform), ())
    ORDER BY combined DESC, platform, is_total, period_date DESC`,
    params: params(filters),
  });
  return decodeRows(PlatformRow, result.rows, PLATFORM_RELATION);
}
export async function queryPerformanceChannels(filters: PerformanceFilters, source?: ChannelSource) {
  const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
  const relations =
    !source || source === "both"
      ? [BUSINESS_RELATION, PLATFORM_RELATION]
      : [source === "business" ? BUSINESS_RELATION : PLATFORM_RELATION];
  const selects = relations.map(
    (relation) => `SELECT IFNULL(sm_channel, '(none)') AS channel FROM ${warehouse.table(relation)}
    WHERE sm_store_id = @store_id AND date BETWEEN @start_date AND @end_date`,
  );
  const result = await warehouse.query({
    name: "performance_channels",
    cache: CACHE_POLICY.aggregate,
    maxRows: 50,
    sql: `SELECT DISTINCT channel FROM (${selects.join("\nUNION ALL\n")}) ORDER BY channel`,
    params: params(filters).filter((p) => p.name !== "channel"),
  });
  return decodeRows(z.object({ channel: bq.string() }), result.rows, "performance_channels").map((row) => row.channel);
}
