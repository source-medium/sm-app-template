import { appConfig } from "@/app.config";
import { requireViewer } from "@/lib/auth/require-viewer";
import { csvExport, csvResponse, scopeColumns } from "@/lib/csv.server";
import { getOverview } from "./queries";
import { overviewOptions } from "./filters";
import { overviewSummaryRows } from "./summary-rows";

/** Re-read the applied summary filters; export period rows and one explicitly marked full total. */
export async function GET(request: Request): Promise<Response> {
  await requireViewer();
  return csvExport(
    request,
    async (scope) => {
      const { params, storeId, range, mode } = scope;
      const filters = { storeId, range, ...overviewOptions(params) };
      const data = await getOverview(filters);
      const rows = overviewSummaryRows(data, filters);
      return csvResponse(
        `${mode}-summary-${filters.grain}-${range.from}-${range.to}.csv`,
        [
          ...scopeColumns(scope),
          { header: "sales_channel", value: () => filters.channel },
          { header: "grain", value: () => filters.grain },
          { header: "row_type", value: (row) => row.rowType },
          { header: "period_from", value: (row) => row.from },
          { header: "period_to", value: (row) => row.to },
          { header: "net_revenue", value: (row) => row.netRevenue, numeric: true },
          ...(data.workspace?.revisions.workspace_cvr
            ? [
                {
                  header: "commerce_cvr",
                  value: (row: (typeof rows)[number]) => row.commerce_cvr ?? null,
                  numeric: true,
                },
              ]
            : []),
          { header: "summary_orders", value: (row) => row.orders, numeric: true },
          { header: "ad_spend", value: (row) => row.adSpend, numeric: true },
          { header: "website_sessions", value: (row) => row.sessions, numeric: true },
          { header: "report", value: () => "overview" },
        ],
        rows,
      );
    },
    { maxDays: appConfig.summaryMaxDays },
  );
}
