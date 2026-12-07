/** Metadata observations are not pipeline completion or business-result evidence. */
export type Availability = "accessible" | "missing" | "denied" | "incompatible" | "unknown";
/**
 * How long a view that only annotates or gates report data waits for evidence about it before it
 * reports the sources unknown: the status line's `loadReportMetadata` `waitMs` and every readiness
 * check. A page whose content is the evidence (Templates, Explore) does not use it and waits for the answer.
 */
export const METADATA_WAIT_MS = 2500;
export type DictionaryObservation = {
  dataset: string;
  relation: string;
  storeId: string | null;
  hasData: boolean | null;
  recentRecord: boolean | null;
  observedDate: string | null;
};
export type SourceEvidence = {
  dataset: string;
  relation: string;
  scope: "store" | "global" | "unknown";
  metadata: Availability;
  consistency: "consistent" | "inconsistent" | "unknown";
  observedDate: string | null;
  /** Whether the dictionary observed rows for this store; null when it published no consistent store-scoped fact. */
  hasData: boolean | null;
  freshness: "unknown";
  completeness: "unknown";
  quality: "unknown";
};

export function sourceEvidence(
  dataset: string,
  relation: string,
  storeId: string,
  observations: readonly DictionaryObservation[],
  metadata: Availability = "accessible",
): SourceEvidence {
  const matching = observations.filter((row) => row.dataset === dataset && row.relation === relation);
  const scoped = matching.filter((row) => row.storeId === storeId);
  const global = matching.filter((row) => row.storeId === null);
  const facts = new Set(
    scoped.map(({ hasData, recentRecord, observedDate }) => JSON.stringify([hasData, recentRecord, observedDate])),
  );
  const consistent = facts.size === 1;
  return {
    dataset,
    relation,
    metadata,
    scope: scoped.length ? "store" : global.length ? "global" : "unknown",
    consistency: facts.size > 1 ? "inconsistent" : consistent ? "consistent" : "unknown",
    observedDate: consistent ? (scoped[0]?.observedDate ?? null) : null,
    hasData: consistent ? (scoped[0]?.hasData ?? null) : null,
    freshness: "unknown",
    completeness: "unknown",
    quality: "unknown",
  };
}
