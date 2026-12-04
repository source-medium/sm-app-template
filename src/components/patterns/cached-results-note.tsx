import { requireViewer } from "@/lib/auth/require-viewer";
import { formatInstant } from "@/lib/format";

/**
 * Beneath a missing-data notice: when the query cache served part of this request, how old its
 * oldest result may be. An answer of "none" is served stale like any other (query-cache.server.ts),
 * so the notice it leads to says so, as DataRegion's "Loaded at" line does for loaded results.
 */
export async function CachedResultsNote({ timeZone }: { timeZone: string }) {
  const access = await requireViewer();
  const queriedAt = access.mode === "live" ? access.request.provenance.oldestQueriedAt : null;
  if (!queriedAt) return null;
  return (
    <p className="mt-2 text-xs text-muted-foreground" data-slot="data-cached-from">
      {"Includes cached results queried at "}
      <time dateTime={queriedAt}>{formatInstant(queriedAt, timeZone, true)}</time>
    </p>
  );
}
