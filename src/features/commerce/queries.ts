import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import type { ReportFilters } from "@/lib/filters";
import { sampleCommerceRows, sampleWorklistOptions } from "./sample";
import type { CommerceModule } from "./modules";
import { NO_WORKLIST_FILTERS, type Worklist, type WorklistFilters, type WorklistOption } from "./worklist-filters";

import { queryCommerceRows, queryWorklistOptions } from "./bigquery";

export async function getCommerceRows(
  module: CommerceModule,
  filters: ReportFilters,
  timeZone: string,
  today: string,
  worklist?: WorklistFilters,
) {
  const access = await requireViewer({ storeId: filters.storeId });
  const applied = worklist ?? NO_WORKLIST_FILTERS;
  if (access.mode === "sample") return sampleCommerceRows(module, filters, today, applied);
  return queryCommerceRows(module, filters, timeZone, applied);
}

/** The team, channel, priority or location values a worklist's filters offer for the store. */
export async function getWorklistOptions(
  worklist: Worklist,
  filters: ReportFilters,
  today: string,
): Promise<WorklistOption[]> {
  const access = await requireViewer({ storeId: filters.storeId });
  if (access.mode === "sample") return sampleWorklistOptions(worklist, filters, today);
  return queryWorklistOptions(worklist, filters);
}
