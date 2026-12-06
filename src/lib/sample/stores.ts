/**
 * The synthetic stores every sample view shares. Stores in different stages, so the picker
 * and the "no cross-store totals" rule are exercised from the first run, in
 * different time zones, as dim_stores would publish them. They use USD, the
 * sample report currency independently of the live deployment's settings.
 */
export const SAMPLE_STORES = [
  {
    id: "sample-store-a",
    label: "Sample Store A",
    domain: "a.example.com",
    logoUrl: "/sample-stores/store-a.svg",
    brand: "Sample Brand",
    timeZone: "America/New_York",
    currency: "USD",
  },
  {
    id: "sample-store-b",
    label: "Sample Store B",
    domain: "b.example.com",
    logoUrl: "/sample-stores/store-b.svg",
    brand: "Sample Brand",
    timeZone: "America/Los_Angeles",
    currency: "USD",
  },
  {
    id: "sample-store-c",
    label: "Sample Store C",
    domain: "c.example.com",
    logoUrl: null,
    brand: "Sample Brand",
    timeZone: "America/New_York",
    currency: "USD",
  },
] as const;

/** Only stores with published sample records have a scale. Store C has connected no feeds. */
export const SAMPLE_STORE_SCALE: ReadonlyMap<string, number> = new Map([
  ["sample-store-a", 1],
  ["sample-store-b", 0.35],
]);

/** Missing feeds in the synthetic warehouse, used by both readiness and sample queries. */
const SAMPLE_MISSING_SOURCES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "sample-store-b",
    new Set([
      "rpt_subscriptions_performance_daily",
      "obt_subscriptions",
      "rpt_fulfillment_backlog_daily",
      "rpt_shopify_order_fulfillment",
      "dim_subscriptions",
      "rpt_subscription_signup_cohort_retention",
      "obt_subscription_charges",
    ]),
  ],
]);

export function sampleHasSource(storeId: string, relation: string): boolean {
  return SAMPLE_STORE_SCALE.has(storeId) && !SAMPLE_MISSING_SOURCES.get(storeId)?.has(relation);
}
