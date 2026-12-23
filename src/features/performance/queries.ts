import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import type { ReportFilters } from "@/lib/filters";
import type { TimeGrain } from "@/lib/time-grain";
import { sampleSummaryChannels } from "@/lib/sample/executive-summary";
import { queryBusiness, queryPlatforms, queryPerformanceChannels } from "./bigquery";
import type { BusinessRecord } from "./rows";
import { sampleBusiness, samplePlatforms } from "./sample";
import { sellingChannels } from "@/lib/sales-channels";

export type PerformanceFilters = ReportFilters & { grain: TimeGrain; channel: string | null };
export async function getBusiness(filters: PerformanceFilters): Promise<BusinessRecord[]> {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryBusiness(filters) : sampleBusiness(filters);
}
export async function getPlatforms(filters: PerformanceFilters) {
  const access = await requireViewer({ storeId: filters.storeId });
  return access.mode === "live" ? queryPlatforms(filters) : samplePlatforms(filters);
}
export type ChannelSource = "business" | "platforms" | "both";
export async function getPerformanceChannels(filters: PerformanceFilters, source?: ChannelSource) {
  const access = await requireViewer({ storeId: filters.storeId });
  // Sample platform channels are a subset of the summary's, so it lists every option, as the live union does.
  return sellingChannels(
    access.mode === "live"
      ? await queryPerformanceChannels(filters, source)
      : sampleSummaryChannels(filters.storeId, filters.range),
  );
}
