import { appConfig } from "@/app.config";
import { requireViewer } from "@/lib/auth/require-viewer";
import { csvExport, csvResponse, exportError, scopeColumns } from "@/lib/csv.server";
import { periodRange } from "@/lib/time-grain";
import { getBusiness, getPlatforms } from "./queries";
import { businessRatios, platformRatios } from "./measures";
import { BUSINESS_FIELDS, PLATFORM_FIELDS, scopePlatformRecords, workspaceFields, type BusinessRecord } from "./rows";
import { performanceOptions } from "./filters";
import { workspaceColumns, workspaceProblem } from "@/lib/data/workspace-metrics";

/** The report's ratios by the names a file gives them, which has no column heads to explain a short one. */
const BUSINESS_RATIOS = {
  average: "net_revenue_per_order",
  mer: "mer",
  new_customer_mer: "new_customer_mer",
  cac: "customer_acquisition_cost",
  new_customer_share: "new_customer_fraction_of_orders",
  cpo: "spend_per_order",
  cps: "spend_per_session",
  spend_share: "spend_fraction_of_net_revenue",
  first_average: "first_revenue_per_order",
  repeat_average: "repeat_revenue_per_order",
  repeat_share: "repeat_fraction_of_net_revenue",
} satisfies Record<keyof ReturnType<typeof businessRatios>, string>;
const PLATFORM_RATIOS = {
  ctr: "ctr_fraction",
  cpm: "cpm",
  cpc: "cpc",
  cvr: "platform_cvr_fraction",
  roas: "platform_roas",
  average: "platform_revenue_per_conversion",
  cpo: "platform_cpo",
} satisfies Record<keyof ReturnType<typeof platformRatios>, string>;

/** Exact source measures, the report's own ratios of them and full-selection totals, scoped identically to the report. */
export async function GET(request: Request): Promise<Response> {
  await requireViewer();
  return csvExport(
    request,
    async (scope) => {
      const { params, storeId, range, mode } = scope;
      const { view, grain, channel, platform } = performanceOptions(params);
      const filters = { storeId, range, grain, channel };
      const rows =
        view === "business"
          ? (await getBusiness(filters)).map((row) => ({ ...row, ...businessRatios(row) }))
          : scopePlatformRecords(await getPlatforms(filters), platform).map((row) => ({
              ...row,
              ...platformRatios(row),
            }));
      const workspace = view === "business" ? (rows[0] as BusinessRecord | undefined)?.workspace : undefined;
      const problem = workspaceProblem(workspace);
      if (problem) return exportError(503, problem);
      const exported = view === "business" && !rows.some((row) => !row.is_total) ? [] : rows;
      const [measures, ratios] =
        view === "business" ? [BUSINESS_FIELDS, BUSINESS_RATIOS] : [PLATFORM_FIELDS, PLATFORM_RATIOS];
      const fields = [...Object.keys(measures).map((field) => [field, field] as const), ...Object.entries(ratios)];
      // The report has no conversion rate of its own, only one the workspace defines.
      if (workspaceFields(workspace).has("conversion_rate")) fields.push(["conversion_rate", "conversion_rate"]);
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
          ...fields.map(([field, header]) => ({
            header,
            numeric: true,
            value: (row: (typeof rows)[number]) => {
              const value = row[field as keyof typeof row];
              return typeof value === "string" || typeof value === "number" || typeof value === "bigint" ? value : null;
            },
          })),
        ],
        exported,
      );
    },
    { maxDays: appConfig.summaryMaxDays },
  );
}
