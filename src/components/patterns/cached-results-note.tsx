import { requireViewer } from "@/lib/auth/require-viewer";
import { formatInstant } from "@/lib/format";

/**
 * How old the oldest answer the query cache served may be, in the one wording every report surface
 * uses: DataRegion's "Loaded at" line and the note beneath a missing-data notice.
 */
export function CachedFrom({ at, timeZone }: { at: string; timeZone: string }) {
  return (
    <span data-slot="data-cached-from">
      {"Some numbers are from "}
      <time dateTime={at}>{formatInstant(at, timeZone, true)}</time>
    </span>
  );
}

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
    <p className="mt-2 text-xs text-muted-foreground">
      <CachedFrom at={queriedAt} timeZone={timeZone} />
    </p>
  );
}
