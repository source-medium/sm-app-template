import { appConfig } from "@/app.config";
import { requireViewer } from "@/lib/auth/require-viewer";
import { csvExport, csvResponse, exportError, scopeColumns } from "@/lib/csv.server";
import { getOverview } from "./queries";
import { overviewOptions } from "./filters";
import { overviewSummaryRows } from "./summary-rows";
import { workspaceColumns, workspaceProblem } from "@/lib/data/workspace-metrics";

/** Re-read the applied summary filters; export period rows and one explicitly marked full total. */
export async function GET(request: Request): Promise<Response> {
  await requireViewer();
  return csvExport(
    request,
    async (scope) => {
      const { params, storeId, range, mode } = scope;
      const filters = { storeId, range, ...overviewOptions(params) };
      const data = await getOverview(filters);
      const problem = workspaceProblem(data.workspace?.status);
      if (problem) return exportError(503, problem);
      const rows = overviewSummaryRows(data, filters);
      return csvResponse(
        `${mode}-summary-${filters.grain}-${range.from}-${range.to}.csv`,
        [
          ...scopeColumns(scope),
          { header: "sales_channel", value: () => filters.channel },
          { header: "grain", value: () => filters.grain },
          ...workspaceColumns(data.workspace?.status),
          { header: "row_type", value: (row) => row.rowType },
          { header: "period_from", value: (row) => row.from },
          { header: "period_to", value: (row) => row.to },
          { header: "net_revenue", value: (row) => row.netRevenue, numeric: true },
          ...(data.workspace?.replaced.includes("conversionRate")
            ? [
                {
                  header: "conversion_rate",
                  value: (row: (typeof rows)[number]) => row.conversionRate ?? null,
                  numeric: true,
                },
              ]
            : []),
          ...(data.workspace?.replaced.includes("mer")
            ? [{ header: "mer", value: (row: (typeof rows)[number]) => row.mer ?? null, numeric: true }]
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
