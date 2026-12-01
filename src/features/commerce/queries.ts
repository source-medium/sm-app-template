import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import type { ReportFilters } from "@/lib/filters";
import { sampleCommerceRows } from "./sample";
import type { CommerceModule } from "./modules";

import { queryCommerceRows } from "./bigquery";
export async function getCommerceRows(module: CommerceModule, filters: ReportFilters, timeZone: string, today: string) {
  const access = await requireViewer({ storeId: filters.storeId });
  if (access.mode === "sample") return sampleCommerceRows(module, filters, today);
  return queryCommerceRows(module, filters, timeZone);
}
