/**
 * sm-app-template integration file. Template version: 0.1.0 (unreleased).
 *
 * One JSON object per line with a fixed key set and no free text, so a host's
 * log search works on day one. Never log rows, keys, Authorization headers,
 * passwords, or SQL. Replace `emit` to forward events to an error tracker.
 */

export type LogEvent = {
  event: "bq_query" | "app_cache" | "managed_context_refused" | "viewer_denied" | "config_error" | "token_exchange";
  level: "info" | "warn" | "error";
  build?: string;
  app?: string | null;
  query?: string | null;
  /** The data API's request id (a support code), when a managed call produced one. */
  request_id?: string | null;
  /** This app's own per-request id, shared by every line the request produced. */
  app_request_id?: string | null;
  /**
   * How the query cache handled a query: served (`hit`, or `stale` while a background run replaces it),
   * ran (`miss`, `bypass`, or `revalidate` for that background run, which an `app_cache` line with a
   * `cache_tier` reports when it took another isolate's newer entry instead), or could not store (`skip`,
   * `error`). An `app_cache` `miss` with `error_reason: wait_ended` is a caller that stopped waiting for a run.
   */
  app_cache?: "hit" | "stale" | "miss" | "bypass" | "revalidate" | "skip" | "error" | null;
  cache_tier?: string | null;
  job_project?: string | null;
  job_id?: string | null;
  /** BigQuery's id for a short-query-mode answer that created no job. */
  query_id?: string | null;
  location?: string | null;
  duration_ms?: number | null;
  bytes_billed?: string | null;
  cache_hit?: boolean | null;
  rows?: number | null;
  truncated?: boolean | null;
  error_kind?: string | null;
  error_reason?: string | null;
  http_status?: number | null;
  cancel?: "requested" | "failed" | null;
  guard?: string | null;
  variables?: string[] | null;
};

const KEYS = [
  "event",
  "level",
  "build",
  "app",
  "query",
  "request_id",
  "app_request_id",
  "app_cache",
  "cache_tier",
  "job_project",
  "job_id",
  "query_id",
  "location",
  "duration_ms",
  "bytes_billed",
  "cache_hit",
  "rows",
  "truncated",
  "error_kind",
  "error_reason",
  "http_status",
  "cancel",
  "guard",
  "variables",
] as const satisfies readonly (keyof LogEvent)[];

function formatLogLine(event: LogEvent, now: Date = new Date()): string {
  const line: Record<string, unknown> = { ts: now.toISOString() };
  for (const key of KEYS) line[key] = event[key] ?? null;
  return JSON.stringify(line);
}

export let emit = (line: string, level: LogEvent["level"]): void => {
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/** Test seam: capture lines instead of printing them. */
export function setLogEmitter(next: typeof emit): void {
  emit = next;
}

export function logEvent(event: LogEvent): void {
  emit(formatLogLine(event), event.level);
}
