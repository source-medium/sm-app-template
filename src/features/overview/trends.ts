import "server-only";
import { buildChartData } from "@/components/charts/chart-data";
import { comparisonDates, type Comparison } from "@/lib/comparison";
import { decimalToNumber, sumDecimals } from "@/lib/data/decimal";
import { toChartNumber } from "@/lib/data/decode";
import { datesInRange, type DateRange } from "@/lib/filters";
import { formatDate, formatDay, moneyAxis } from "@/lib/format";
import { OVERVIEW_MEASURE_KEYS, presentOverviewMeasures, type OverviewMeasureKey } from "./measures";
import { OVERVIEW_WORKSPACE, overviewBindings } from "./metrics";
import type { OverviewDay, OverviewField, OverviewMeasures } from "./queries";
import { ratioInputs } from "./rows";
import type { MetricValue } from "@/lib/comparison";

export const TREND_MODES = [
  { value: "daily", label: "Daily values" },
  { value: "cumulative", label: "Cumulative values" },
] as const;
export type TrendMode = (typeof TREND_MODES)[number]["value"];

/** The stored measures each trend reads; a replaced ratio is its own input. A missing input is a gap. */
export function trendInputs(
  key: OverviewMeasureKey,
  replaced: readonly OverviewField[],
  standard?: readonly OverviewField[],
): readonly OverviewField[] {
  if (key === "mer" && replaced.includes("mer")) return ["mer"];
  switch (key) {
    case "revenue":
      return ["netRevenue"];
    case "orders":
      return ["orders"];
    case "average":
    case "mer":
      return ratioInputs(key, standard);
    case "spend":
      return ["adSpend"];
    case "sessions":
      return ["sessions"];
    case "conversion_rate":
      return ["conversionRate"];
  }
}

/**
 * Whether a measure reads a workspace value. That value need not add up
 * across dates (a ratio or distinct count), so the measure is never summed or
 * grouped: it stays daily in cumulative charts and long sparklines.
 */
export function readsWorkspace(key: OverviewMeasureKey, replaced: readonly OverviewField[]): boolean {
  return trendInputs(key, replaced).some((field) => replaced.includes(field));
}

/**
 * A missing date or measure makes its cumulative total unknown from that point on. Only additive inputs
 * accumulate: a workspace value (`replaced`) is never added up, so its cumulative total is unknown.
 */
export function trendDays(
  days: OverviewDay[],
  range: DateRange,
  mode: TrendMode,
  replaced: readonly OverviewField[] = [],
): Map<string, OverviewDay> {
  const adds = (field: OverviewField) => !replaced.includes(field);
  const byDate = new Map(days.map((day) => [day.date, day]));
  let revenue: string | null = "0";
  let orders: number | null = 0;
  let spend: string | null = "0";
  let sessions: bigint | null = 0n;
  return new Map(
    datesInRange(range).map((date) => {
      const day = byDate.get(date);
      if (mode === "daily")
        return [
          date,
          {
            date,
            ...(day?.average !== undefined ? { average: day.average } : {}),
            ...(day?.mer !== undefined ? { mer: day.mer } : {}),
            ...(day?.conversionRate !== undefined ? { conversionRate: day.conversionRate } : {}),
            netRevenue: day?.netRevenue ?? null,
            orders: day?.orders ?? null,
            adSpend: day?.adSpend ?? null,
            sessions: day?.sessions ?? null,
          },
        ];
      revenue =
        revenue === null || day?.netRevenue == null || !adds("netRevenue")
          ? null
          : sumDecimals([revenue, day.netRevenue]);
      orders = orders === null || day?.orders == null || !adds("orders") ? null : orders + day.orders;
      spend = spend === null || day?.adSpend == null || !adds("adSpend") ? null : sumDecimals([spend, day.adSpend]);
      // Standard sessions are exact INT64.
      sessions =
        sessions === null || day?.sessions == null || !adds("sessions") ? null : sessions + BigInt(day.sessions);
      return [date, { date, netRevenue: revenue, orders, adSpend: spend, sessions }];
    }),
  );
}

const chartValue = (amount: MetricValue | null) => (typeof amount === "string" ? decimalToNumber(amount) : amount);

/**
 * One chart per KPI measure, formatted like the KPI cards. Ratios divide the
 * day's (or the running) totals. Each period accumulates on its own calendar
 * before comparison dates are aligned.
 */
export function overviewTrends(
  days: OverviewDay[],
  range: DateRange,
  mode: TrendMode,
  currency: string | null,
  comparison?: { period: Comparison; days: OverviewDay[] },
  replaced: readonly OverviewField[] = [],
) {
  const baseline = comparison?.period.range;
  const aligned = comparison ? comparisonDates(range, comparison.period) : [];
  const rowsFor = (rowMode: TrendMode) => {
    const current = trendDays(days, range, rowMode, replaced);
    const prior =
      baseline && comparison ? trendDays(comparison.days, baseline, rowMode, replaced) : new Map<string, OverviewDay>();
    return [...current.values()].map((day, index) => {
      const priorDate = aligned[index];
      const previous = priorDate ? prior.get(priorDate) : undefined;
      return {
        day,
        presented: presentOverviewMeasures(day, currency),
        priorDate,
        previous,
        previousPresented: previous ? presentOverviewMeasures(previous, currency) : null,
      };
    });
  };
  const daily = rowsFor("daily");
  const accumulated = mode === "cumulative" ? rowsFor("cumulative") : daily;
  const mixed = mode === "cumulative" && OVERVIEW_MEASURE_KEYS.some((key) => readsWorkspace(key, replaced));
  return OVERVIEW_MEASURE_KEYS.filter((key) => key !== "conversion_rate" || replaced.includes("conversionRate")).map(
    (key) => {
      const whole = mode === "cumulative" && readsWorkspace(key, replaced);
      const rows = whole ? daily : accumulated;
      const binding = overviewBindings.find((item) => item.id === key);
      const inputs = trendInputs(key, replaced);
      const point = (row: OverviewDay | undefined, presented: ReturnType<typeof presentOverviewMeasures> | null) => {
        // A refused ratio is standard, so it can have a value on a day its workspace input has none.
        const missing =
          !row || !presented || (presented[key].amount === null && inputs.some((field) => row[field] == null));
        return {
          value: chartValue(presented?.[key].amount ?? null),
          display: missing
            ? mode === "cumulative" && !whole
              ? "Incomplete cumulative data"
              : "No data"
            : (presented?.[key].display ?? ""),
        };
      };
      return {
        key,
        label:
          (binding?.label ?? OVERVIEW_WORKSPACE.conversionRate.label) + (mixed ? (whole ? " by day" : " to date") : ""),
        valueFormat:
          key === "conversion_rate"
            ? ("percent" as const)
            : binding?.format === "currency"
              ? moneyAxis(currency)
              : ("number" as const),
        ...buildChartData(
          rows.map(({ day, presented, priorDate, previous, previousPresented }) => {
            const previousPoint = point(previous, previousPresented);
            return {
              label: formatDay(day.date),
              values: {
                [key]: point(day, presented),
                ...(baseline
                  ? {
                      [`previous_${key}`]: {
                        ...previousPoint,
                        display: priorDate
                          ? `${previousPoint.display} (${formatDate(priorDate)})`
                          : "No matching calendar day",
                      },
                    }
                  : {}),
              },
            };
          }),
        ),
      };
    },
  );
}

/** Up to eight weeks a sparkline shows each day; longer periods show weeks, so the line reads as a trend rather than weekday noise. */
export const SPARKLINE_DAILY_DAYS = 56;

/**
 * A KPI sparkline's points for one measure, from days lined up with the
 * selected dates (undefined where a date has no rows). Long periods group
 * seven dates per point, counted back from the last date: a measure that adds
 * up shows its daily average over the dates with rows, so a short oldest week
 * does not dip, and a ratio divides the week's totals. A point with no rows, or a missing input, is a gap.
 */
export function sparklineValues(
  days: readonly (OverviewDay | undefined)[],
  key: OverviewMeasureKey,
  currency: string | null,
  replaced: readonly OverviewField[] = [],
): (number | bigint | null)[] {
  // A workspace value may be a ratio or distinct count, which cannot be combined into a sparkline bucket.
  if (readsWorkspace(key, replaced))
    return days.map((day) => (day ? chartValue(presentOverviewMeasures(day, currency)[key].amount) : null));
  const size = days.length > SPARKLINE_DAILY_DAYS ? 7 : 1;
  const points: (number | bigint | null)[] = [];
  // Weeks count back from the last date, so the newest point is a whole week and any short one is the oldest.
  for (let end = days.length; end > 0; end -= size) {
    const present = days.slice(Math.max(0, end - size), end).filter((day): day is OverviewDay => day !== undefined);
    if (!present.length) {
      points.unshift(null);
      continue;
    }
    // A day with rows but a missing input leaves the whole point unknown, never a smaller total.
    // A workspace value is never added up, so a point that would sum one is unknown too.
    const missing = (field: OverviewField) => replaced.includes(field) || present.some((day) => day[field] === null);
    const totals: OverviewMeasures = {
      netRevenue: missing("netRevenue") ? null : sumDecimals(present.map((day) => day.netRevenue)),
      orders: missing("orders") ? null : present.reduce((sum, day) => sum + (day.orders ?? 0), 0),
      adSpend: missing("adSpend") ? null : sumDecimals(present.map((day) => day.adSpend)),
      sessions: missing("sessions") ? null : present.reduce((sum, day) => sum + BigInt(day.sessions ?? 0n), 0n),
    };
    const measure = presentOverviewMeasures(totals, currency)[key];
    const amount = measure.amount;
    if (size === 1 || !measure.additive || amount === null) {
      points.unshift(typeof amount === "string" ? decimalToNumber(amount) : amount);
      continue;
    }
    const total = typeof amount === "string" ? decimalToNumber(amount) : toChartNumber(amount);
    points.unshift(total === null ? null : total / present.length);
  }
  return points;
}
