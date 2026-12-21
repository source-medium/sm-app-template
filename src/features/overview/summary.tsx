import "server-only";
import { loadedRevisions, overviewMetrics } from "./metrics";
import { MetricDefinition } from "@/components/patterns/metric-definition";
import { Download } from "lucide-react";
import { DataTable, type DataTableRow } from "@/components/patterns/data-table";
import { SelectFilter } from "@/components/patterns/select-filter";
import { buttonVariants } from "@/components/ui/button";
import { withParams, type DateParams } from "@/lib/filters";
import { formatDateRange } from "@/lib/format";
import { TIME_GRAINS } from "@/lib/time-grain";
import { presentOverviewMeasures } from "./measures";
import { overviewSummaryRows } from "./summary-rows";
import type { OverviewData, OverviewFilters, OverviewMeasures } from "./queries";
import { SectionHeader } from "@/components/patterns/section-header";

function cells(label: string, measures: OverviewMeasures, currency: string | null): DataTableRow["cells"] {
  const presented = presentOverviewMeasures(measures, currency);
  return {
    period: { display: label },
    revenue: { display: presented.revenue.display, sort: presented.revenue.sort },
    ...(measures.conversionRate !== undefined
      ? { conversion_rate: { display: presented.conversion_rate.display, sort: presented.conversion_rate.sort } }
      : {}),
    orders: { display: presented.orders.display, sort: presented.orders.sort },
    average: { display: presented.average.display, sort: presented.average.sort },
    spend: { display: presented.spend.display, sort: presented.spend.sort },
    mer: { display: presented.mer.display, sort: presented.mer.sort },
    sessions: { display: presented.sessions.display, sort: presented.sessions.sort },
  };
}

export function OverviewSummary({
  data,
  filters,
  dates,
  currency,
  timeZone,
}: {
  data: OverviewData;
  filters: OverviewFilters;
  /** The applied dates as the CSV link pins them. */
  dates: DateParams;
  currency: string | null;
  timeZone: string;
}) {
  const bindings = overviewMetrics(loadedRevisions(data.workspace?.status), data.workspace?.standard);
  const records = overviewSummaryRows(data, filters);
  const rows = records
    .filter((row) => row.rowType === "period")
    .map((row) => ({
      id: row.from,
      cells: cells(formatDateRange(row), row, currency),
    }));
  return (
    <section aria-labelledby="summary-heading" className="flex flex-col gap-3">
      <SectionHeader
        id="summary-heading"
        title="Business summary"
        description="Selected dates only. Weeks start Monday; edge weeks and months may be partial."
        actions={
          <>
            <SelectFilter name="grain" label="Summary rows" value={filters.grain ?? "day"} options={[...TIME_GRAINS]} />
            <a
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={withParams(
                "/overview/export",
                {},
                {
                  store: filters.storeId,
                  ...dates,
                  grain: filters.grain ?? "day",
                  sales_channel: filters.channel ?? "",
                },
              )}
            >
              <Download aria-hidden />
              Download CSV
            </a>
          </>
        }
      />
      <DataTable
        caption="Business summary"
        columns={(
          [
            { key: "period", header: "Period", sortable: false },
            { key: "revenue", header: "Net revenue", align: "right" },
            { key: "orders", header: "Orders", align: "right" },
            { key: "average", header: "Revenue / order", align: "right" },
            { key: "spend", header: "Ad spend", align: "right" },
            { key: "mer", header: "MER", align: "right" },
            { key: "sessions", header: "Sessions", align: "right" },
            ...(data.workspace?.replaced.includes("conversionRate")
              ? [{ key: "conversion_rate", header: "Conversion rate", align: "right" } as const]
              : []),
          ] as const
        ).map((column) => {
          const binding = bindings.find((binding) => binding.id === column.key);
          return {
            ...column,
            ...(binding
              ? {
                  definition: (
                    <MetricDefinition
                      binding={binding}
                      scope={{
                        filters: { store: filters.storeId, ...filters.range, sales_channel: filters.channel ?? null },
                        currency,
                        timeZone,
                      }}
                    />
                  ),
                }
              : {}),
          };
        })}
        rows={rows}
        totals={data.totals ? { id: "total", cells: cells("Selected period total", data.totals, currency) } : undefined}
      />
    </section>
  );
}
