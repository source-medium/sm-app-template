import { requireViewer } from "@/lib/auth/require-viewer";
import {
  standardSectionNote,
  workspaceChannels,
  workspaceFilters,
  workspaceProblem,
} from "@/lib/data/workspace-metrics";
import { appConfig } from "@/app.config";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportPage } from "@/components/shell/report-page";
import { ReportControls } from "@/components/shell/report-controls";
import { SalesChannelScope } from "@/components/patterns/sales-channel-scope";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { SelectFilter } from "@/components/patterns/select-filter";
import { MultiChannelFilter, SalesChannelFilter } from "@/components/patterns/multi-channel-filter";
import { buttonVariants } from "@/components/ui/button";
import { parseChoice, withParams, type SearchParams } from "@/lib/filters";
import { TIME_GRAINS } from "@/lib/time-grain";
import { getBusiness, getPlatforms, getPerformanceChannels, type PerformanceFilters } from "./queries";
import { BUSINESS_RELATION, BUSINESS_WORKSPACE, PLATFORM_RELATION, PLATFORM_STANDARD } from "./rows";
import { performanceOptions } from "./filters";
import { BusinessTable, PlatformFilter, PlatformTables, METRIC_GROUPS } from "./tables";
import { adPlatformLabel } from "@/lib/ad-platforms";

export const metadata: Metadata = { title: "Performance tables" };
export default async function PerformancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const { view, grain, platform, channel } = performanceOptions(params);
  // Only the business view's source copy and agent filters need the workspace before the page frame renders.
  const access = view === "business" ? await requireViewer() : undefined;
  const definitions = access?.mode === "live" ? access.warehouse.workspace?.definitions : undefined;
  const businessMetrics = Object.values(BUSINESS_WORKSPACE).map((item) => item.metric);
  // A channel selection the contract cannot express keeps standard definitions.
  const replacing = workspaceChannels(channel) !== null && businessMetrics.some((metric) => definitions?.[metric]);
  const group = parseChoice(
    params,
    "metric_group",
    METRIC_GROUPS.map((item) => item.value),
    "revenue",
  );
  return (
    <ReportPage
      appliesDefinitions
      dataStatusAfterControls
      maxDays={appConfig.summaryMaxDays}
      title="Performance tables"
      description="Business and ad platform results, by day, week or month."
      pathname="/performance"
      params={{ ...params, sales_channel: channel ?? "" }}
      agentFilters={{
        ...(replacing ? workspaceFilters(definitions, businessMetrics) : {}),
        view,
        grain,
        platform: view === "platforms" ? platform : null,
        metric_group: view === "business" ? group : null,
        sales_channel: channel,
      }}
      sources={[
        {
          relation: view === "business" ? BUSINESS_RELATION : PLATFORM_RELATION,
          scope: replacing
            ? "Measures with a workspace definition use their published sources. Other measures are the selected store, dates and sales channels, aggregated into calendar periods."
            : view === "business"
              ? "Selected store, dates and sales channels, aggregated into calendar periods. Orders are published order measures; revenue and orders count valid sales channels."
              : "Selected store, dates and sales channels, aggregated by advertising source_system and calendar period. Platform attribution is not deduplicated.",
        },
      ]}
    >
      {({ filters, dates, timeZone, currency, dataStatus, missingSection }) => {
        const selected: PerformanceFilters = { ...filters, grain, channel };
        const scope = `${filters.storeId}|${filters.range.from}|${filters.range.to}|${channel}`;
        const applied = <MultiChannelFilter channels={[]} />;
        const otherView = view === "business" ? "platforms" : "business";
        const missing = missingSection?.(view, view === "business" ? "Business performance" : "Platform performance");
        const otherMissing = missingSection?.(otherView, "");
        // A relation that is not published would fail the channel union; one with no rows only adds none.
        const channelSource = Promise.all([missing, otherMissing]).then(([mine, other]) =>
          mine?.absent ? otherView : other?.absent ? view : "both",
        );
        const roster = channelSource.then((source) => getPerformanceChannels(selected, source));
        roster.catch(() => undefined); // The picker and the summary handle its failure.
        const platformData = view === "platforms" ? getPlatforms(selected) : null;
        platformData?.catch(() => undefined); // The roster and tables handle the same query's failure.
        const appliedPlatform = <PlatformFilter platform={platform} />;
        const reportLabel =
          view === "business"
            ? "Business"
            : `Platform detail: ${platform ? adPlatformLabel(platform) : "Combined platforms"}`;
        const grainLabel = TIME_GRAINS.find((item) => item.value === grain)?.label.toLowerCase();
        const download = (
          <a
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={withParams(
              "/performance/export",
              {},
              { store: filters.storeId, ...dates.fixed, sales_channel: channel ?? "", grain, view, platform },
            )}
          >
            Download {view === "business" ? "business" : "platform"} CSV
          </a>
        );
        const businessActions = (
          <>
            <a
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={withParams(
                "/overview",
                {},
                { store: filters.storeId, ...dates.live, sales_channel: channel ?? "", compare: "year" },
              )}
            >
              Compare last year in Overview
            </a>
            {download}
          </>
        );
        return (
          <div className="flex flex-col gap-4 sm:gap-6">
            <ReportControls
              summary={[
                `${reportLabel}, ${grainLabel}`,
                view === "business" && METRIC_GROUPS.find((item) => item.value === group)?.label,
                <SalesChannelScope key="channel" selection={channel} roster={roster} />,
              ]}
            >
              <SelectFilter
                name="view"
                label="Report"
                value={view}
                options={[
                  { value: "business", label: "Business performance" },
                  { value: "platforms", label: "Platform performance" },
                ]}
              />
              <SelectFilter name="grain" label="Period" value={grain} options={[...TIME_GRAINS]} />
              {view === "business" && (
                <SelectFilter name="metric_group" label="Metrics" value={group} options={[...METRIC_GROUPS]} />
              )}
              <SalesChannelFilter key={scope} value={channel}>
                <Suspense key={scope} fallback={<LoadingState variant="control" label="Loading sales channels" />}>
                  <DataRegion
                    timestamp={false}
                    load={() => roster}
                    isEmpty={() => false}
                    emptyMessage="No sales channels."
                    errorContent={applied}
                  >
                    {(channels) => <MultiChannelFilter channels={channels} />}
                  </DataRegion>
                </Suspense>
              </SalesChannelFilter>
              {platformData && (
                <Suspense
                  key={`platform-options|${scope}|${grain}|${platform}`}
                  fallback={
                    <>
                      {appliedPlatform}
                      <LoadingState variant="control" label="Loading platforms" />
                    </>
                  }
                >
                  <DataRegion
                    timestamp={false}
                    load={() => platformData}
                    isEmpty={() => false}
                    emptyMessage="No platforms."
                    errorContent={appliedPlatform}
                    // An unpublished platform table is explained below the controls, not in them.
                    missing={missing?.then((unavailable) => unavailable && { ...unavailable, notice: appliedPlatform })}
                  >
                    {(records) => <PlatformFilter records={records} platform={platform} />}
                  </DataRegion>
                </Suspense>
              )}
            </ReportControls>
            {dataStatus}
            {view === "business" ? (
              <Suspense
                key={`business|${scope}|${grain}|${group}`}
                fallback={<LoadingState variant="table" label="Loading business performance" />}
              >
                <DataRegion
                  timestamp={timeZone}
                  load={() => getBusiness(selected)}
                  missing={missing}
                  isEmpty={(rows) => !rows.some((row) => !row.is_total) && !workspaceProblem(rows[0]?.workspace)}
                  emptyMessage="No business rows match this store, sales channel, and date range."
                  emptyAction={
                    channel
                      ? {
                          href: withParams("/performance", params, { sales_channel: "" }),
                          label: "Show all sales channels",
                        }
                      : undefined
                  }
                >
                  {(records) => (
                    <BusinessTable
                      records={records}
                      filters={selected}
                      group={group}
                      currency={currency}
                      actions={businessActions}
                    />
                  )}
                </DataRegion>
              </Suspense>
            ) : (
              platformData && (
                <Suspense
                  key={`platforms|${scope}|${grain}|${platform}`}
                  fallback={<LoadingState variant="table" label="Loading platform performance" />}
                >
                  <DataRegion
                    timestamp={timeZone}
                    load={() => platformData}
                    missing={missing}
                    isEmpty={(rows) => !rows.some((row) => !row.is_total)}
                    emptyMessage="No platform rows match this store, sales channel, and date range."
                    emptyAction={
                      channel
                        ? {
                            href: withParams("/performance", params, { sales_channel: "" }),
                            label: "Show all sales channels",
                          }
                        : undefined
                    }
                  >
                    {(records) => (
                      <>
                        <PlatformStandardNote />
                        <PlatformTables
                          records={records}
                          filters={selected}
                          currency={currency}
                          platform={platform}
                          actions={download}
                        />
                      </>
                    )}
                  </DataRegion>
                </Suspense>
              )
            )}
          </div>
        );
      }}
    </ReportPage>
  );
}

/** Platform rows keep standard definitions; name the workspace ones they leave out. Loads inside the region, never holding the page. */
async function PlatformStandardNote() {
  const access = await requireViewer();
  const definitions = access.mode === "live" ? access.warehouse.workspace?.definitions : undefined;
  const note = standardSectionNote(definitions, "Platform performance", PLATFORM_STANDARD);
  return note ? <p className="text-sm text-muted-foreground">{note}</p> : null;
}
