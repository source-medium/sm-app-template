/**
 * Overview's data contract: daily store totals and period totals from
 * rpt_executive_summary_daily, for one store and an inclusive date range.
 * Live and sample implementations return exactly this shape. Money is in the
 * warehouse's reporting currency, as SourceMedium's models publish it.
 */
import "server-only";
import {
  alignReads,
  earliest,
  overlayDates,
  overlayTotal,
  workspaceOverlay,
  type Overlay,
  type WorkspaceRead,
  type WorkspaceStatus,
} from "@/lib/data/workspace-metrics";
import { requireViewer, type ViewerAccess } from "@/lib/auth/require-viewer";
import type { TimeGrain } from "@/lib/time-grain";
import type { DateRange, ReportFilters } from "@/lib/filters";
import {
  slotChanges,
  type BaselineRanges,
  type ComparisonPlan,
  type PeriodChanges,
  type PeriodCoverage,
} from "@/lib/comparison";
import { decimalToNumber, ratio } from "@/lib/data/decimal";
import { WarehouseError } from "@/lib/data/warehouse-error";
import { queryOverview, queryOverviewChannels } from "./bigquery";
import { sampleOverview } from "./sample";
import { ratioInputs } from "./rows";
import { OVERVIEW_WORKSPACE } from "./metrics";
import { sampleSummaryChannels } from "@/lib/sample/executive-summary";
import { sellingChannels } from "@/lib/sales-channels";

export type OverviewMeasures = {
  /** NUMERIC, exact decimal text, in the reporting currency: SUM(order_net_revenue). */
  netRevenue: string | null;
  /** INT64 in the warehouse (order_count), read as a number for its ratios. */
  orders: number | null;
  /** INT64, exact; a workspace's sessions are a number and need not be whole. */
  sessions: bigint | number | null;
  /** NUMERIC, exact decimal text, in the reporting currency: SUM(ad_spend). */
  adSpend: string | null;
  /**
   * MER and average order value: a workspace's own, read whole for each date and period, or the standard ratio when
   * an operand was refused. Absent when the page divides the numbers it shows.
   */
  mer?: number | null;
  average?: number | null;
  /** A workspace's own conversion rate (SUMMARY_CATALOG_RATIOS); absent unless the workspace replaces it. */
  conversionRate?: number | null;
};

/** The numbers Overview reads that a workspace can replace (OVERVIEW_WORKSPACE). */
export type OverviewField = "netRevenue" | "orders" | "sessions" | "adSpend" | "mer" | "average" | "conversionRate";

/** The workspace definitions this load applied, and the coverage of each replaced number. */
export type OverviewWorkspace = {
  status: WorkspaceStatus;
  /** Numbers read from the workspace, or unknown after a failed read. Never summed across dates. */
  replaced: OverviewField[];
  standard: OverviewField[];
  latest: Partial<Record<OverviewField, string | null>>;
};

export type OverviewFilters = ReportFilters & { channel?: string | null; grain?: TimeGrain };

export type OverviewDay = OverviewMeasures & { date: string };

export type PurchaseMeasures = { netRevenue: string | null; orders: number | null };
/**
 * New and repeat orders, the standard totals they reconcile against for the unclassified balance, and the standard ad
 * spend New customer MER and customer acquisition cost divide by.
 */
export type PurchaseMix = {
  first: PurchaseMeasures;
  repeat: PurchaseMeasures;
  total: PurchaseMeasures;
  adSpend: string | null;
};

export type RevenueDeductions = {
  gross: string | null;
  discounts: string | null;
  refunds: string | null;
  net: string | null;
};

export type RevenueContribution = {
  channel: string | null;
  revenue: string | null;
};

export type OverviewData = {
  workspace?: OverviewWorkspace;
  /** Optional supporting breakdown; never used to compute the report totals. */
  contributions?: RevenueContribution[] | null;
  revenue: RevenueDeductions | null;
  /** One entry per date that has rows; missing dates stay missing (gaps). */
  days: OverviewDay[];
  /** Period totals computed in the same query; null when the range is empty. */
  totals: OverviewMeasures | null;
  summaries: OverviewDay[];
  /** Published new/repeat order measures, not distinct customer counts. */
  purchases: PurchaseMix | null;
  /** Latest date with rows in this query, from MAX(date). Null when the range is empty. */
  latestDate: string | null;
};

type LoadedOverview = { data: OverviewData; reads?: WorkspaceRead<OverviewField>[] };

/** One range's standard rows and, separately, its workspace reads; sample data has none. */
async function loadOverview(access: ViewerAccess, filters: OverviewFilters): Promise<LoadedOverview> {
  return access.mode === "live" ? queryOverview(filters) : { data: await sampleOverview(filters) };
}

function withWorkspace({ data, reads }: LoadedOverview): OverviewData {
  return reads ? applyOverviewWorkspace(data, workspaceOverlay(OVERVIEW_WORKSPACE, reads)) : data;
}

export async function getOverview(filters: OverviewFilters): Promise<OverviewData> {
  const access = await requireViewer({ storeId: filters.storeId });
  return withWorkspace(await loadOverview(access, filters));
}

/** Options are scoped to the selected store and dates, before applying the channel filter. */
export async function getOverviewChannels(filters: ReportFilters): Promise<string[]> {
  const access = await requireViewer({ storeId: filters.storeId });
  return sellingChannels(
    access.mode === "live"
      ? await queryOverviewChannels(filters)
      : sampleSummaryChannels(filters.storeId, filters.range),
  );
}

export type OverviewBaseline = { data: OverviewData; error: null } | { data: null; error: WarehouseError };

export type OverviewReport = {
  current: OverviewData;
  /** One entry per comparison slot: its data, or why it failed; null when the slot has no dates. */
  baselines: [OverviewBaseline | null, OverviewBaseline | null];
  /** Each period's latest date with rows, for slotChanges(). */
  coverage: PeriodCoverage;
};

/**
 * One slot's view of the report, in the shape the highlights and chart
 * overlay read: the current period against that one baseline, and whether
 * its changes show, decided once by slotChanges() as the KPI cards decide
 * theirs. Changes are hidden when the slot has no data.
 */
export type OverviewSlice = {
  current: OverviewData;
  comparison: OverviewBaseline | null;
  changes: PeriodChanges;
};

/**
 * Whether each comparison shows, for numbers read from `fields`. A workspace
 * definition has its own coverage: a number is complete through the earliest
 * last date among its inputs, the summary's for a standard input and the
 * workspace read's for a replaced one.
 */
export function overviewChanges(report: OverviewReport, plan: ComparisonPlan, fields: readonly OverviewField[]) {
  if (!fields.some((field) => report.current.workspace?.replaced.includes(field)))
    return slotChanges(plan, report.coverage);
  const latest = (data?: OverviewData | null) =>
    data
      ? earliest(
          fields.map((field) =>
            data.workspace?.replaced.includes(field) ? (data.workspace.latest[field] ?? null) : data.latestDate,
          ),
        )
      : null;
  return slotChanges(plan, {
    latest_date: latest(report.current),
    previous_latest_date: latest(report.baselines[0]?.data),
    second_latest_date: latest(report.baselines[1]?.data),
  });
}

export function overviewSlice(report: OverviewReport, slot: 0 | 1, plan: ComparisonPlan | undefined): OverviewSlice {
  const comparison = report.baselines[slot];
  return {
    current: report.current,
    comparison,
    changes:
      plan && comparison?.data ? overviewChanges(report, plan, ["netRevenue"])[slot] : { show: false, issue: null },
  };
}

/** Up to three bounded, independently aggregated periods, read side by side; Off makes only the current-period query. */
export async function getOverviewReport(filters: OverviewFilters, baselines: BaselineRanges): Promise<OverviewReport> {
  const access = await requireViewer({ storeId: filters.storeId });
  type Settled = { loaded: LoadedOverview; error: null } | { loaded: null; error: WarehouseError };
  const load = (range: DateRange | null): Promise<Settled> | null =>
    range
      ? loadOverview(access, { ...filters, range }).then(
          (loaded): Settled => ({ loaded, error: null }),
          (error: unknown): Settled => {
            if (!(error instanceof WarehouseError)) throw error;
            return { loaded: null, error };
          },
        )
      : null;
  const [now, ...slots] = await Promise.all([loadOverview(access, filters), load(baselines[0]), load(baselines[1])]);
  // A number uses one definition in every period the page compares.
  const [nowReads, ...slotReads] = alignReads([now.reads, ...slots.map((slot) => slot?.loaded?.reads)]);
  const current = withWorkspace({ data: now.data, reads: nowReads });
  const [first, second] = slots.map((slot, index): OverviewBaseline | null =>
    !slot
      ? null
      : slot.loaded
        ? { data: withWorkspace({ data: slot.loaded.data, reads: slotReads[index] }), error: null }
        : { data: null, error: slot.error },
  );
  return {
    current,
    baselines: [first ?? null, second ?? null],
    coverage: {
      latest_date: current.latestDate,
      previous_latest_date: first?.data?.latestDate ?? null,
      second_latest_date: second?.data?.latestDate ?? null,
    },
  };
}

/**
 * Overview with the workspace's values in place of its own for every number
 * the workspace replaces, at each date, period and the whole range. Ratios
 * computed from these rows follow. A workspace value may be a ratio or a
 * distinct count, so each period and the total come from its own rows.
 */
function applyOverviewWorkspace(data: OverviewData, overlay: Overlay<OverviewField>): OverviewData {
  const blank: OverviewMeasures = { netRevenue: null, sessions: null, adSpend: null, orders: null };
  const { status, replaced, latest, standard } = overlay;
  const standardMer = !replaced.includes("mer") && ratioInputs("mer", standard).length === 0;
  const standardAverage = !replaced.includes("average") && ratioInputs("average", standard).length === 0;
  const merge = (row: OverviewMeasures | null | undefined, values: Partial<Record<OverviewField, unknown>>) => {
    const base = row ?? blank;
    const merged = { ...base, ...values } as OverviewMeasures;
    // A 422 applies to the whole ratio. Its individually valid inputs still
    // display their own workspace numbers on their own cards.
    if (standardMer) merged.mer = ratio(decimalToNumber(base.netRevenue), decimalToNumber(base.adSpend));
    if (standardAverage) merged.average = ratio(decimalToNumber(base.netRevenue), base.orders);
    return merged;
  };
  const join = (rows: OverviewDay[], buckets: Overlay<OverviewField>["days"]) =>
    overlayDates(overlay, new Map(rows.map((row) => [row.date, row])), buckets, (row, date, values) => ({
      ...merge(row, values),
      date,
    }));
  return {
    ...data,
    workspace: { status, replaced, latest, standard },
    days: join(data.days, overlay.days),
    summaries: join(data.summaries, overlay.periods),
    totals:
      data.totals || Object.keys(overlay.total).length
        ? merge(data.totals, overlayTotal(overlay, !!data.totals))
        : null,
    // The channel split reconciles standard net revenue; the workspace's has no channel breakdown.
    ...(replaced.includes("netRevenue") ? { contributions: null } : {}),
  };
}
