import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import type { ReportFilters } from "@/lib/filters";
import { sampleCommerceRows } from "./sample";
import type { CommerceModule, CommerceRows } from "./modules";

import { queryCommerceRows } from "./bigquery";
export async function getCommerceRows(
  module: CommerceModule,
  filters: ReportFilters,
  timeZone: string,
  today: string,
): Promise<CommerceRows> {
  const access = await requireViewer({ storeId: filters.storeId });
  // Sample lists stay within a list's length (sample.test.ts), so they are never partial.
  if (access.mode === "sample") return { rows: sampleCommerceRows(module, filters, today), truncated: false };
  return queryCommerceRows(module, filters, timeZone);
}
