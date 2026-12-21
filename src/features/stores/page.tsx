import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { ReportPage } from "@/components/shell/report-page";
import { DataRegion } from "@/components/patterns/data-region";
import { ErrorState, LoadingState } from "@/components/patterns/data-states";
import { StoreComparisonTable } from "./comparison-table";
import { ComparisonCaption } from "@/components/patterns/comparison-caption";
import { requireViewer } from "@/lib/auth/require-viewer";
import { planRanges } from "@/lib/comparison";
import { single, type SearchParams } from "@/lib/filters";
import { storeReportPath, switchStoreHref } from "@/lib/store-navigation";
import { STORES_RELATION } from "./rows";
import { workspaceSummary, workspaceUnavailableNotice } from "@/lib/data/workspace-metrics";
import { getStoreComparison } from "./queries";

export const metadata: Metadata = { title: "All stores" };

export default async function StoresPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const supplied = single(params, "store");
  const access = await requireViewer(supplied === undefined ? undefined : { storeId: supplied });
  if (access.storeId !== null) {
    const destination = storeReportPath();
    if (!destination) notFound();
    redirect(switchStoreHref(destination, params, access.storeId));
  }
  return (
    <ReportPage
      title="All stores"
      description="Compare performance across stores, then open a store to explore what changed."
      pathname="/stores"
      params={params}
      allStores
      comparisons
      sources={[
        {
          relation: STORES_RELATION,
          scope:
            access.mode === "live" && access.warehouse.workspace?.defaults.workspace_net_revenue
              ? "Orders and spend come from the daily summary. Revenue and its latest date come from the workspace default for each store."
              : "Daily executive summary, aggregated separately for each available store. Revenue and orders count valid sales channels; spend counts every row. No channel filters or cross-store totals.",
        },
      ]}
    >
      {({ filters, plan, timeZone, params: applied, dates }) => (
        <>
          {plan && <ComparisonCaption plan={plan} />}
          <Suspense
            key={`${filters.range.from}|${filters.range.to}|${plan?.slots[0].mode}|${plan?.slots[1].mode}`}
            fallback={<LoadingState variant="table" label="Loading stores" />}
          >
            <DataRegion
              timestamp={timeZone}
              load={() => getStoreComparison(filters.range, planRanges(plan))}
              isEmpty={(data) => !data.length}
              emptyMessage="No stores are available yet."
            >
              {(data) => {
                const workspace = data[0]?.workspace;
                const warning = workspace ? workspaceUnavailableNotice(workspace) : null;
                const summary = workspace ? workspaceSummary(workspace) : null;
                return (
                  <div className="flex flex-col gap-4">
                    {summary && (
                      <p className="text-sm text-muted-foreground">{summary} Dates reflect revenue coverage.</p>
                    )}
                    {warning && <ErrorState title={warning.title} remedy={warning.remedy} />}
                    <StoreComparisonTable
                      data={data}
                      range={filters.range}
                      plan={plan}
                      params={applied}
                      dates={dates.fixed}
                      now={new Date()}
                    />
                  </div>
                );
              }}
            </DataRegion>
          </Suspense>
        </>
      )}
    </ReportPage>
  );
}
