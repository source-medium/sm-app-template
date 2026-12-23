import { requireViewer } from "@/lib/auth/require-viewer";
import {
  standardSectionNote,
  workspaceChannels,
  workspaceFilters,
  workspaceProblem,
  workspaceStandardNote,
  workspaceSummary,
  type Definitions,
} from "@/lib/data/workspace-metrics";
import {
  OVERVIEW_STANDARD_SECTIONS,
  OVERVIEW_WORKSPACE,
  contextRevisions,
  loadedRevisions,
  overviewMetrics,
} from "./metrics";
import { OVERVIEW_RELATION } from "./rows";
import { appConfig } from "@/app.config";
import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AnchoredReportBody } from "@/components/patterns/anchored-report-body";
import { ReportAnchor, type ReportHref } from "@/components/patterns/report-anchor";
import { OverviewTrendSelector } from "./trend-selector";
import { Disclosure } from "@/components/ui/disclosure";
import { DataRegion } from "@/components/patterns/data-region";
import { ErrorState, LoadingState } from "@/components/patterns/data-states";
import { KpiCard, type KpiDelta } from "@/components/patterns/kpi-card";
import type { KpiTrendData } from "@/components/charts/kpi-trend";
import { ComparisonCaption } from "@/components/patterns/comparison-caption";
import { ActiveBaseline } from "@/components/patterns/baseline-switch";
import { kpiDelta, slotDeltas } from "@/components/patterns/kpi-delta";
import { comparisonDates, planParams, planRanges, slotChanges, type ComparisonPlan } from "@/lib/comparison";
import { ReportPage } from "@/components/shell/report-page";
import {
  parseChoice,
  salesChannelLabel,
  withParams,
  datesInRange,
  rangeLength,
  type ReportDates,
  type SearchParams,
} from "@/lib/filters";
import { MetricDefinition } from "@/components/patterns/metric-definition";
import { ChangeBridge } from "@/components/patterns/change-bridge";
import { fromUnits, toUnits } from "@/lib/data/decimal";
import { revenueExplanation, revenueBridge } from "./measures";
import { compactHeadline, formatDateRange, formatMoney } from "@/lib/format";
import { OVERVIEW_MEASURE_KEYS, presentOverviewMeasures, type OverviewMeasureKey } from "./measures";
import {
  getOverviewChannels,
  getOverviewReport,
  overviewChanges,
  overviewSlice,
  type OverviewField,
  type OverviewFilters,
  type OverviewReport,
} from "./queries";
import { overviewOptions, SHOW_TRENDS_PARAM } from "./filters";
import { OverviewControls } from "./controls";
import { OverviewSummary } from "./summary";
import { OverviewRevenue } from "./revenue";
import { OverviewPurchases } from "./purchases";
import { revenueContributions } from "./contributions";
import { ChannelChanges, OverviewHighlights } from "./highlights";
import { SelectFilter } from "@/components/patterns/select-filter";
import {
  overviewTrends,
  readsWorkspace,
  SPARKLINE_DAILY_DAYS,
  sparklineValues,
  TREND_MODES,
  trendInputs,
} from "./trends";
import { ReportControls } from "@/components/shell/report-controls";
import { SalesChannelScope } from "@/components/patterns/sales-channel-scope";

export const metadata: Metadata = { title: "Overview" };
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export default async function OverviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await requireViewer();
  const params = await searchParams;
  const { channel, grain } = overviewOptions(params);
  const definitions = access.mode === "live" ? access.warehouse.workspace?.definitions : undefined;
  // Before the load: a channel selection the contract cannot express keeps standard definitions.
  const revisions = workspaceChannels(channel) === null ? {} : contextRevisions(definitions);
  const replacing = Object.keys(revisions).length > 0;
  const trendMode = parseChoice(
    params,
    "trend",
    TREND_MODES.map((mode) => mode.value),
    "daily",
  );
  return (
    <ReportPage
      appliesDefinitions
      dataStatusAfterControls
      clientPresentationParams={[SHOW_TRENDS_PARAM]}
      chartParams={["metric"]}
      bindings={overviewMetrics(revisions)}
      maxDays={appConfig.summaryMaxDays}
      sources={[
        {
          relation: OVERVIEW_RELATION,
          scope: replacing
            ? "Measures with a workspace definition use their published sources. Other measures are daily summary rows, aggregated over the selected sales channels and dates."
            : "Daily summary rows, aggregated over the selected sales channels and dates. Revenue and order measures count valid sales channels; spend and traffic count every row.",
        },
      ]}
      title="Overview"
      description="How the store is doing across sales, orders, ad spend and efficiency."
      pathname="/overview"
      params={{ ...params, sales_channel: channel ?? "" }}
      agentFilters={{
        ...(replacing
          ? workspaceFilters(
              definitions,
              Object.values(OVERVIEW_WORKSPACE).map((item) => item.metric),
            )
          : {}),
        sales_channel: channel,
        grain,
        trend: trendMode,
      }}
      comparisons="deferred"
    >
      {({ filters, plan, planWithCoverage, timeZone, currency, dataStatus, publicDemo, params: applied, dates }) => {
        const selected: OverviewFilters = { ...filters, channel, grain };
        const comparisonParams = planParams(plan);
        const roster = getOverviewChannels(selected);
        roster.catch(() => undefined); // The picker and the summary handle its failure.
        return (
          <>
            <ReportControls
              summary={[
                <SalesChannelScope key="channel" selection={channel} roster={roster} />,
                TREND_MODES.find((mode) => mode.value === trendMode)?.label,
              ]}
            >
              <OverviewControls filters={selected} roster={roster} />
              <SelectFilter name="trend" label="Trend values" value={trendMode} options={[...TREND_MODES]} />
            </ReportControls>
            {dataStatus}
            {publicDemo && (
              <p className="text-sm text-muted-foreground">
                DemoCo scales summary order counts for privacy. Individual orders won’t add up to these totals.
              </p>
            )}
            <Suspense
              key={`${filters.storeId}|${filters.range.from}|${filters.range.to}|${comparisonParams.compare}|${comparisonParams.compare2}|${channel}|${grain}`}
              fallback={<LoadingState variant="grid" label="Loading the overview" />}
            >
              <DataRegion
                timestamp={timeZone}
                load={() => getOverviewReport(selected, planRanges(plan))}
                isEmpty={(report) =>
                  report.current.days.length === 0 && !workspaceProblem(report.current.workspace?.status)
                }
                emptyMessage="No rows match this store, sales channel, and date range."
                emptyAction={
                  channel
                    ? {
                        href: withParams("/overview", applied, { sales_channel: "" }),
                        label: "Show all sales channels",
                      }
                    : undefined
                }
              >
                {async (report) => (
                  <OverviewView
                    report={report}
                    filters={selected}
                    params={applied}
                    dateParams={dates}
                    plan={await planWithCoverage}
                    currency={currency}
                    trendMode={trendMode}
                    timeZone={timeZone}
                    definitions={definitions}
                    contextHref={withParams(
                      "/overview/export.json",
                      {},
                      {
                        store: filters.storeId,
                        ...dates.fixed,
                        sales_channel: channel ?? "",
                        grain,
                        ...comparisonParams,
                      },
                    )}
                  />
                )}
              </DataRegion>
            </Suspense>
            {appConfig.nav.some((item) => item.href === "/geography") && (
              <p className="text-sm text-muted-foreground">
                <Link
                  prefetch={false}
                  className="font-medium text-foreground underline underline-offset-4"
                  href={withParams(
                    "/geography",
                    {},
                    {
                      store: filters.storeId,
                      ...dates.live,
                      sales_channel: channel ?? "",
                      ...comparisonParams,
                      date_basis: "processed",
                    },
                  )}
                >
                  Explore sales by geography
                </Link>
                . Geography uses valid orders by processed date with a fallback to creation date.
              </p>
            )}
          </>
        );
      }}
    </ReportPage>
  );
}

function OverviewView({
  report,
  filters,
  dateParams,
  params,
  plan,
  currency,
  trendMode,
  timeZone,
  definitions,
  contextHref,
}: {
  timeZone: string;
  /** The workspace's active definitions, for the sections that keep standard ones. */
  definitions?: Definitions;
  /** The JSON export of this exact report. */
  contextHref: string;
  report: OverviewReport;
  filters: OverviewFilters;
  dateParams: ReportDates;
  params: SearchParams;
  plan?: ComparisonPlan;
  currency: string | null;
  trendMode: (typeof TREND_MODES)[number]["value"];
}) {
  const data = report.current;
  const replaced = data.workspace?.replaced ?? [];
  const revisions = loadedRevisions(data.workspace?.status);
  const bindings = overviewMetrics(revisions, data.workspace?.standard);
  // Coverage follows each number's own inputs: the summary's for standard ones, the workspace read's for replaced ones.
  const changesOf = (key: OverviewMeasureKey) =>
    plan ? overviewChanges(report, plan, trendInputs(key, replaced, data.workspace?.standard)) : null;
  const standardChanges = plan ? slotChanges(plan, report.coverage) : null;
  const changes = changesOf("revenue");
  const drivers: OverviewField[] = ["netRevenue", "orders"];
  const bridgeChanges = plan ? overviewChanges(report, plan, drivers) : null;
  // When only one of the two keeps its standard value, revenue per order is standard and cannot split this change.
  const mixedDrivers =
    drivers.some((field) => data.workspace?.standard.includes(field)) &&
    drivers.some((field) => replaced.includes(field));
  const mixed = trendMode === "cumulative" && OVERVIEW_MEASURE_KEYS.some((key) => readsWorkspace(key, replaced));
  const dayByDate = new Map(data.days.map((day) => [day.date, day]));
  const currentMeasures = presentOverviewMeasures(data.totals, currency);
  const baselineMeasures = report.baselines.map((entry) =>
    presentOverviewMeasures(entry?.data?.totals ?? null, currency),
  );
  // Every date in the range, so a date with no rows is a gap in the line, not a zero.
  const dates = datesInRange(filters.range);
  const dailyTableHref: ReportHref =
    filters.grain === "day"
      ? "#summary-heading"
      : { query: { store: filters.storeId, grain: "day" }, fragment: "summary-heading" };
  // Each comparison's days lined up with the selected dates the way the main chart lines them up.
  const selectedDays = dates.map((date) => dayByDate.get(date));
  const comparisonDays = (plan?.slots ?? []).map((slot, index) => {
    const days = report.baselines[index]?.data?.days;
    if (!slot.range || !days) return null;
    const byDate = new Map(days.map((day) => [day.date, day]));
    return {
      label: slot.short,
      days: comparisonDates(filters.range, slot).map((date) => (date ? byDate.get(date) : undefined)),
    };
  });
  function trend(key: OverviewMeasureKey): KpiTrendData {
    return {
      tableHref: dailyTableHref,
      grain: !readsWorkspace(key, replaced) && dates.length > SPARKLINE_DAILY_DAYS ? "week" : "day",
      values: sparklineValues(selectedDays, key, currency, replaced),
      comparisons: plan
        ? comparisonDays.map((slot) =>
            slot ? { label: slot.label, values: sparklineValues(slot.days, key, currency, replaced) } : null,
          )
        : undefined,
    };
  }
  /** One row per comparison slot: the change when coverage allows it, otherwise why not. */
  function deltas(key: OverviewMeasureKey): KpiDelta[] {
    const current = currentMeasures[key];
    return slotDeltas(
      plan,
      changesOf(key),
      (label, slot) =>
        report.baselines[slot]?.data
          ? kpiDelta(
              current.amount,
              baselineMeasures[slot]?.[key].amount ?? null,
              current.format,
              current.better,
              plan ? `vs ${plan.slots[slot].label}` : label,
            )
          : null,
      (slot) => {
        const error = report.baselines[slot]?.error;
        return error ? `Unavailable: ${error.title}` : undefined;
      },
    );
  }
  const scope = {
    filters: { store: filters.storeId, ...filters.range, sales_channel: filters.channel ?? null },
    currency,
    timeZone,
  };
  const standardCards: Record<OverviewMeasureKey, { label: string; description: string }> = {
    conversion_rate: {
      label: "Conversion rate",
      description:
        "Orders shoppers placed divided by website sessions. Subscription renewals are not counted. Advertising conversions per click are separate.",
    },
    revenue: {
      label: "Net revenue",
      description:
        "Published net order revenue across the selected sales channels for this store and period. See Revenue and deductions for the signed components and any unreconciled difference. Amounts use the warehouse's reporting currency.",
    },
    orders: {
      label: "Orders",
      description:
        "Published order counts on the valid sales channels within the selected scope. Counts can include later Shopify cancellations. Order detail uses valid orders only by default.",
    },
    average: {
      label: "Revenue per order",
      description:
        "Net revenue divided by Orders for the same store and period. It uses the published summary count, so it can differ from average revenue per valid order.",
    },
    spend: {
      label: "Ad spend",
      description:
        "Published advertising spend summed across the selected sales channels for this store and period, in the warehouse's reporting currency. It comes from the daily summary, so it can differ by cents from Paid marketing, which sums ad-level rows.",
    },
    mer: {
      label: "Marketing efficiency (MER)",
      description:
        "Net revenue divided by ad spend for the same store and period. This is a blended revenue-to-spend ratio, not ad-platform attributed ROAS.",
    },
    sessions: {
      label: "Website sessions",
      description:
        "Published website session counts summed across the selected sales channels for this store and period. Sessions are visits, not unique people.",
    },
  };
  // A number the workspace replaces is described by its definition; ratios keep their words and follow their inputs.
  const OWN: Partial<Record<OverviewMeasureKey, OverviewField>> = {
    revenue: "netRevenue",
    orders: "orders",
    spend: "adSpend",
    sessions: "sessions",
    mer: "mer",
    conversion_rate: "conversionRate",
  };
  const cards = Object.fromEntries(
    OVERVIEW_MEASURE_KEYS.map((key) => {
      const field = OWN[key];
      const revision = field && revisions[field];
      return [
        key,
        revision
          ? {
              label: standardCards[key].label,
              description: `This workspace's definition v${revision}, calculated over the selected dates. Manage it in Data Catalog, Metrics.`,
            }
          : standardCards[key],
      ];
    }),
  ) as Record<OverviewMeasureKey, { label: string; description: string }>;

  /**
   * Everything that reads one comparison slot: the chart overlay, the biggest
   * changes and the detail tables. Both slots are rendered and the caption's
   * switch shows one, so switching makes no request.
   */
  const slotView = (slot: 0 | 1) => {
    const baseline = plan?.slots[slot];
    const slice = overviewSlice(report, slot, plan);
    const contributions = revenueContributions(slice);
    const compared = slice.comparison?.data ?? null;
    const range = baseline?.range;
    const showDelta = changes?.[slot]?.show ?? false;
    const showBridge = !mixedDrivers && (bridgeChanges?.[slot]?.show ?? false);
    // Daily lines align date by date, so they still show; period totals change only when coverage allows.
    const showLines = Boolean(range && compared);
    const bridge = showBridge ? revenueBridge(data.totals, compared?.totals ?? null) : null;
    const charts = overviewTrends(
      data.days,
      filters.range,
      trendMode,
      currency,
      showLines && baseline && compared ? { period: baseline, days: compared.days } : undefined,
      replaced,
    );
    return {
      // Products ranks changes against its first slot. Follow the displayed overlay,
      // including switches made without a server request.
      decliners: baseline?.range &&
        rangeLength(filters.range) <= appConfig.dateRange.maxDays &&
        appConfig.nav.some((item) => item.href === "/products") && (
          <Link
            prefetch={false}
            href={withParams(
              "/products",
              {},
              {
                store: filters.storeId,
                ...dateParams.live,
                sales_channel: filters.channel ?? "",
                compare: baseline.mode,
                compare2: plan?.slots[slot === 0 ? 1 : 0].mode ?? null,
                ranking: "decliners",
                metric: "revenue",
              },
            )}
          >
            Which products lost ground?
          </Link>
        ),
      note:
        showDelta &&
        compared &&
        (data.days.length < rangeLength(filters.range) || (range && compared.days.length < rangeLength(range))) ? (
          <p className="text-sm text-muted-foreground">
            Some dates have no rows. Compare period totals with care; missing days are not zeros.
          </p>
        ) : null,
      charts: (
        <OverviewTrendSelector
          param="metric"
          kind="line"
          categoryHeader="Date"
          titleSuffix={trendMode === "cumulative" ? (mixed ? undefined : "to date") : "by day"}
          metrics={charts.map((chart) => {
            const binding = bindings.find((item) => item.id === chart.key);
            return {
              ...chart,
              definition: binding && <MetricDefinition binding={binding} scope={scope} />,
              series: [
                { key: chart.key, label: chart.label, color: "var(--chart-1)" },
                ...(showLines
                  ? [
                      {
                        key: `previous_${chart.key}`,
                        label: capitalize(baseline?.short ?? "comparison"),
                        color: "var(--chart-2)",
                        dashed: true,
                      },
                    ]
                  : []),
              ],
            };
          })}
        />
      ),
      bridge: bridge && range && (
        <section aria-label="Revenue drivers" className="flex min-w-0 flex-col gap-2 p-5">
          <div>
            <h2 className="font-semibold tracking-tight">{revenueExplanation(bridge)}</h2>
            <p className="text-xs text-muted-foreground">vs {formatDateRange(range)}</p>
          </div>
          <ChangeBridge
            items={[
              { label: "Order volume", value: toUnits(bridge.volume) },
              { label: "Revenue per order", value: toUnits(bridge.value) },
            ]}
            totalLabel="Net change"
            format={(n) => formatMoney(fromUnits(n), currency)}
          />
          <p className="mt-auto text-xs text-muted-foreground">
            Volume uses the earlier revenue per order. The remaining change comes from revenue per order.
          </p>
        </section>
      ),
      // The channel split reconciles standard net revenue, which the workspace's replaces.
      channels: !replaced.includes("netRevenue") && baseline && (
        <ChannelChanges
          contributions={contributions}
          currency={currency}
          baseline={baseline}
          params={{ ...params, baseline: slot === 1 ? "b" : undefined, [SHOW_TRENDS_PARAM]: undefined }}
        />
      ),
      highlights: (
        <OverviewHighlights
          contributions={contributions}
          report={slice}
          filters={filters}
          comparison={baseline}
          currency={currency}
        />
      ),
      purchases: (
        <OverviewPurchases
          current={data.purchases}
          previous={compared?.purchases ?? null}
          comparedTo={standardChanges?.[slot]?.show && range ? formatDateRange(range) : undefined}
          currency={currency}
        />
      ),
      revenue: (
        <OverviewRevenue
          current={data.revenue}
          previous={compared?.revenue ?? null}
          compare={standardChanges?.[slot]?.show ?? false}
          currency={currency}
        />
      ),
    };
  };
  const views = [slotView(0), slotView(1)] as const;
  const pick = (key: keyof (typeof views)[0]) =>
    plan ? <ActiveBaseline a={views[0][key]} b={views[1][key]} /> : views[0][key];

  function metricCard(key: OverviewMeasureKey) {
    const card = cards[key];
    const secondary = key === "average" || key === "sessions";
    const current = currentMeasures[key];
    const binding = bindings.find((binding) => binding.id === key);
    const comparisons = deltas(key);
    return (
      <KpiCard
        key={key}
        headline={key === "revenue"}
        label={card.label}
        description={card.description}
        binding={binding}
        scope={scope}
        value={
          secondary
            ? current.display
            : compactHeadline(current.amount, current.display, binding?.format ?? "number", currency)
        }
        trend={secondary || key === "revenue" ? trend(key) : undefined}
        compact={key === "orders" || key === "spend" || key === "mer" || key === "conversion_rate"}
        fullValue={current.display}
        deltas={key === "revenue" ? comparisons.map((row) => ({ ...row, short: undefined })) : comparisons}
      />
    );
  }

  return (
    <AnchoredReportBody>
      {/* The switch picks the comparison every chart and table uses, KPI sparklines included; KPI cards show both changes as numbers. */}
      {plan && (
        <ComparisonCaption plan={plan} issues={changes?.map((change) => change.issue)}>
          <p>
            {rangeLength(filters.range)} selected days
            {plan.slots
              .filter((slot) => slot.range)
              .map((slot) => ` vs ${rangeLength(slot.range ?? filters.range)} days (${slot.label})`)
              .join("")}
            .
          </p>
          {report.baselines.map((entry, index) =>
            entry?.data ? (
              <p key={index}>
                Days with rows ({plan.slots[index]?.label}): {data.days.length}/{rangeLength(filters.range)} selected;{" "}
                {entry.data.days.length}/{rangeLength(plan.slots[index]?.range ?? filters.range)} comparison. Missing
                days are not zeros; a day with rows can still be incomplete.
              </p>
            ) : null,
          )}
          {plan.slots.some((slot) => slot.mode === "year" && slot.range) && (
            <p>
              Last year compares calendar dates, not matched weekdays. Period boundaries use Feb 28 when needed;
              unmatched leap days are gaps in comparison lines.
            </p>
          )}
        </ComparisonCaption>
      )}
      {pick("note")}
      <section aria-label="Period totals" className="rounded-xl border bg-card shadow-card">
        <div className="grid grid-cols-1 divide-y xl:grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] xl:divide-x xl:divide-y-0">
          <div className="min-w-0 [&>[data-slot=card]]:border-0 [&>[data-slot=card]]:shadow-none">
            {metricCard("revenue")}
          </div>
          {pick("channels")}
          {pick("bridge")}
        </div>
        <div
          className={
            replaced.includes("conversionRate")
              ? "grid gap-px overflow-clip rounded-b-xl border-t bg-border sm:grid-cols-2 lg:grid-cols-4"
              : "grid divide-y overflow-clip rounded-b-xl border-t sm:grid-cols-3 sm:divide-x sm:divide-y-0"
          }
        >
          {metricCard("orders")}
          {metricCard("spend")}
          {metricCard("mer")}
          {replaced.includes("conversionRate") && metricCard("conversion_rate")}
        </div>
      </section>
      {(() => {
        const notes = [workspaceSummary(data.workspace?.status), workspaceStandardNote(data.workspace?.status)].filter(
          Boolean,
        );
        return notes.length ? <p className="text-sm text-muted-foreground">{notes.join(" ")}</p> : null;
      })()}
      {(() => {
        const notice = workspaceProblem(data.workspace?.status);
        return notice ? <ErrorState title={notice.title} remedy={notice.remedy} /> : null;
      })()}
      {report.baselines.map((entry, index) => {
        const notice = workspaceProblem(entry?.data?.workspace?.status, plan?.slots[index]?.label);
        return notice ? (
          <ErrorState key={index} title={notice.title} remedy={notice.remedy} />
        ) : entry?.error ? (
          <ErrorState
            key={index}
            title={`Comparison unavailable (${plan?.slots[index]?.label ?? "comparison"}): ${entry.error.title}`}
            remedy={entry.error.remedy}
            detail={entry.error.detail}
            requestId={entry.error.requestId}
          />
        ) : null;
      })}
      <section id="performance-trends" aria-label="Performance trends" className="flex flex-col gap-3">
        {filters.channel && <h2 className="font-semibold wrap-anywhere">{salesChannelLabel(filters.channel)}</h2>}
        {trendMode === "cumulative" && (
          <p className="max-w-prose text-sm text-muted-foreground">
            {mixed &&
              "Measures that read a workspace definition stay daily because adding them can give an incorrect total. "}
            Each cumulative line starts at its own period&apos;s first day. A missing date or measure stops its
            cumulative line; missing values are never treated as zeros. KPI cards and the business summary remain period
            totals.
          </p>
        )}
        {pick("charts")}
        <ReportAnchor
          className="w-fit text-sm text-muted-foreground underline underline-offset-4"
          href={dailyTableHref}
        >
          Open daily business summary
        </ReportAnchor>
      </section>
      {pick("highlights")}
      <div className="flex flex-col-reverse gap-3 text-sm">
        <Disclosure summary="About these numbers" variant="note">
          <div className="max-w-prose space-y-1.5 text-sm text-muted-foreground">
            <p>
              Summary orders can include later Shopify cancellations. Refunds post on the refund date. Products uses
              valid lines by order processing date.
            </p>
          </div>
        </Disclosure>
        <nav
          className="flex flex-wrap gap-2 font-medium text-accent-foreground [&_a]:rounded-md [&_a]:bg-accent [&_a]:px-3 [&_a]:py-2 [&_a]:hover:underline"
          aria-label="Investigate performance"
        >
          <Link
            prefetch={false}
            href={withParams(
              "/overview",
              {},
              {
                store: filters.storeId,
                sales_channel: filters.channel ?? "",
                range: "last-week",
                compare: "previous",
                compare2: "off",
              },
            )}
          >
            What changed last week?
          </Link>
          {pick("decliners")}
        </nav>
      </div>

      {/* More of the report, folded: set apart from the sections above so it never reads as their notes. */}
      <div className="flex flex-col gap-1 border-t pt-3">
        <Disclosure summary="More metrics">
          <div className="space-y-6">
            <section aria-label="Secondary metrics" className="grid gap-4 sm:grid-cols-2">
              {metricCard("average")}
              {metricCard("sessions")}
            </section>
            {(() => {
              const note = standardSectionNote(
                definitions,
                "New vs repeat purchases",
                OVERVIEW_STANDARD_SECTIONS.purchases,
              );
              return note && <p className="text-sm text-muted-foreground">{note}</p>;
            })()}
            {pick("purchases")}
          </div>
        </Disclosure>
        {(() => {
          const note = standardSectionNote(definitions, "Revenue and deductions", OVERVIEW_STANDARD_SECTIONS.revenue);
          return note && <p className="text-sm text-muted-foreground">{note}</p>;
        })()}
        {pick("revenue")}
        <Disclosure summary="Daily summary and downloads" id="summary-details">
          <OverviewSummary
            data={data}
            filters={filters}
            dates={dateParams.fixed}
            currency={currency}
            timeZone={timeZone}
          />
          <a className="mt-3 inline-block text-sm underline underline-offset-4" href={contextHref}>
            Download JSON with context
          </a>
        </Disclosure>
      </div>
    </AnchoredReportBody>
  );
}
