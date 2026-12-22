import { appConfig } from "@/app.config";
import { requireViewer } from "@/lib/auth/require-viewer";
import { csvExport, csvResponse, exportError, scopeColumns } from "@/lib/csv.server";
import { periodRange } from "@/lib/time-grain";
import { getBusiness, getPlatforms } from "./queries";
import { BUSINESS_FIELDS, PLATFORM_FIELDS, scopePlatformRecords, workspaceFields, type BusinessRecord } from "./rows";
import { performanceOptions } from "./filters";
import { workspaceColumns, workspaceProblem } from "@/lib/data/workspace-metrics";

/** Exact source measures and full-selection totals, scoped identically to the report. */
export async function GET(request: Request): Promise<Response> {
  await requireViewer();
  return csvExport(
    request,
    async (scope) => {
      const { params, storeId, range, mode } = scope;
      const { view, grain, channel, platform } = performanceOptions(params);
      const filters = { storeId, range, grain, channel };
      const rows =
        view === "business" ? await getBusiness(filters) : scopePlatformRecords(await getPlatforms(filters), platform);
      const fields = Object.keys(view === "business" ? BUSINESS_FIELDS : PLATFORM_FIELDS);
      const workspace = view === "business" ? (rows[0] as BusinessRecord | undefined)?.workspace : undefined;
      const problem = workspaceProblem(workspace);
      if (problem) return exportError(503, problem);
      // A ratio the workspace replaces is not computable from the exported measures, so it is exported itself.
      if (view === "business") {
        const replaced = workspaceFields(workspace);
        for (const ratio of ["mer", "conversion_rate"] as const) if (replaced.has(ratio)) fields.push(ratio);
      }
      return csvResponse(
        `${mode}-performance-${view}-${grain}-${range.from}-${range.to}.csv`,
        [
          ...scopeColumns(scope, view),
          { header: "sales_channels", value: () => channel },
          { header: "grain", value: () => grain },
          { header: "platform", value: () => (view === "platforms" ? platform || "combined" : null) },
          ...workspaceColumns(workspace),
          { header: "row_type", value: (row) => (row.is_total ? "total" : "period") },
          {
            header: "period_from",
            value: (row) => (row.period_date ? periodRange(row.period_date, grain, range).from : range.from),
          },
          {
            header: "period_to",
            value: (row) => (row.period_date ? periodRange(row.period_date, grain, range).to : range.to),
          },
          ...fields.map((field) => ({
            header: field,
            numeric: true,
            value: (row: (typeof rows)[number]) => {
              const value = row[field as keyof typeof row];
              return typeof value === "string" || typeof value === "number" || typeof value === "bigint" ? value : null;
            },
          })),
        ],
        rows,
      );
    },
    { maxDays: appConfig.summaryMaxDays },
  );
}
