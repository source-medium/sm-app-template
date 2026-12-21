import "server-only";
import { z } from "zod";
import type { ReportFilters } from "../filters";
import type { TimeGrain } from "../time-grain";
import { bq, decodeRows } from "./decode";
import type { QueryResult } from "./bigquery-rest.server";
import { WarehouseError } from "./warehouse-error";

export const defaultsSchema = z.object({
  workspace_net_revenue: z.number().int().positive().optional(),
  workspace_cvr: z.number().int().positive().optional(),
});
export type Defaults = z.infer<typeof defaultsSchema>;
type Key = keyof Defaults;
type SeriesRead = {
  key: Key;
  revision: number;
  store: string;
  start: string;
  end: string;
  grain: TimeGrain;
};
export type MetricRead =
  | SeriesRead
  | {
      key: "workspace_net_revenue";
      revision: number;
      stores: string[];
      grain: "store";
      start: string;
      end: string;
    };
export type Workspace = { defaults: Defaults; read: (selection: MetricRead) => Promise<QueryResult> };
export type WorkspaceStatus = { revisions: Defaults; unavailable: Key[] };

type Values = { revenue?: string | null; commerce_cvr?: number | null };
type Buckets = Map<string, Values>;

const bucket = z.object({
  metric_date: bq.date().nullable(),
  metric_day: bq.date().nullable().optional(),
});
const revenueRow = bucket.extend({ workspace_net_revenue: bq.numeric().nullable() });
const cvrRow = bucket.extend({ workspace_cvr: bq.float64().nullable() });

// Each series has a full-window row. Its dates and period boundaries may
// differ from the summary's. Never fill gaps with the standard metric.
async function series(workspace: Workspace, selection: SeriesRead) {
  const result = await workspace.read(selection);
  const { key, grain } = selection;
  const corrupt = () => WarehouseError.incompatible(key, "metric_date");
  if (result.truncated) throw corrupt();
  const rows =
    key === "workspace_net_revenue" ? decodeRows(revenueRow, result.rows, key) : decodeRows(cvrRow, result.rows, key);
  // BigQuery GROUP BY GROUPING SETS returns zero rows when no rows match WHERE.
  if (rows.length === 0) {
    return {
      days: new Map(),
      periods: new Map(),
      total: key === "workspace_net_revenue" ? { revenue: null } : { commerce_cvr: null },
    };
  }
  const days: Buckets = new Map(),
    periods: Buckets = new Map();
  let total: Values | undefined;
  for (const row of rows) {
    const value: Values =
      "workspace_net_revenue" in row ? { revenue: row.workspace_net_revenue } : { commerce_cvr: row.workspace_cvr };
    const { metric_date: period, metric_day: day } = row;
    if (grain !== "day" && day === undefined) throw corrupt();
    if (day != null) {
      if (period !== null || grain === "day" || days.has(day)) throw corrupt();
      days.set(day, value);
    } else if (period !== null) {
      if (periods.has(period)) throw corrupt();
      periods.set(period, value);
    } else {
      if (total) throw corrupt();
      total = value;
    }
  }
  if (!total) throw corrupt();
  return { days: grain === "day" ? periods : days, periods, total };
}

export async function workspaceMetrics(
  workspace: Workspace | undefined,
  filters: ReportFilters & { channel?: string | null; grain?: TimeGrain },
) {
  if (!workspace || filters.channel) return;
  const revisions = workspace.defaults;
  const status: WorkspaceStatus = { revisions, unavailable: [] };
  const latest: Partial<Record<Key, string | null>> = {};
  const days: Buckets = new Map(),
    periods: Buckets = new Map();
  const empty: Values = {};
  const total: Values = {};
  const keys = Object.keys(revisions) as Key[];
  for (const key of keys) {
    if (key === "workspace_net_revenue") empty.revenue = null;
    else empty.commerce_cvr = null;
  }
  const merge = (target: Buckets, source: Buckets) => {
    for (const [date, value] of source) target.set(date, { ...target.get(date), ...value });
  };
  await Promise.all(
    keys.map(async (key) => {
      const revision = revisions[key];
      if (!revision) return;
      try {
        const result = await series(workspace, {
          key,
          revision,
          store: filters.storeId,
          start: filters.range.from,
          end: filters.range.to,
          grain: filters.grain ?? "day",
        });
        latest[key] = [...result.days.keys()].sort().at(-1) ?? null;
        merge(days, result.days);
        merge(periods, result.periods);
        Object.assign(total, result.total);
      } catch (error) {
        if (!(error instanceof WarehouseError)) throw error;
        status.unavailable.push(key);
      }
    }),
  );
  // Keep the full set of dates, including dates only the customer's table has.
  function join<T>(
    base: Map<string, T>,
    buckets: Buckets,
    make: (row: T | undefined, date: string, values: Values) => T,
  ) {
    return [...new Set([...base.keys(), ...buckets.keys()])]
      .sort()
      .map((date) => make(base.get(date), date, { ...empty, ...buckets.get(date) }));
  }
  return { status, latest, days, periods, total: { ...empty, ...total }, join };
}

function workspaceMetricLabel(key: Key) {
  return key === "workspace_cvr" ? "Commerce CVR" : "Net revenue";
}

function joinMetricLabels(labels: string[]) {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

export function workspaceSummary({ revisions, unavailable }: WorkspaceStatus): string | null {
  const active = (Object.keys(revisions) as Key[])
    .filter((key) => revisions[key] && !unavailable.includes(key))
    .map(workspaceMetricLabel);
  if (active.length === 0) return null;
  return `Custom workspace ${active.length === 1 ? "definition" : "definitions"} active for ${joinMetricLabels(active)}.`;
}

export function workspaceUnavailableNotice(
  { unavailable }: WorkspaceStatus,
  prefix?: string,
): { title: string; remedy: string } | null {
  if (unavailable.length === 0) return null;
  const order: Key[] = ["workspace_net_revenue", "workspace_cvr"];
  const names = joinMetricLabels(order.filter((key) => unavailable.includes(key)).map(workspaceMetricLabel));
  return {
    title: prefix ? `${prefix}: custom workspace metric unavailable` : "Custom workspace metric unavailable",
    remedy: `Could not load the workspace definition for ${names}. Reload the page to try again.`,
  };
}

// Keep the agent handoff aligned with the values on screen.
export function workspaceFilters(defaults?: Defaults) {
  return Object.fromEntries(Object.entries(defaults ?? {}).map(([key, revision]) => [key, "v" + revision]));
}
