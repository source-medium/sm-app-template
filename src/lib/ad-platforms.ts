/**
 * Advertising platforms are `rpt_ad_performance_daily.source_system` values (meta_ads, google_ads, ...).
 * That relation's `sm_channel` is the sales channel an ad is credited to (online_dtc, amazon), not the
 * platform that delivered it. URLs, SQL and CSV exports keep the published value, with an alias read as
 * its platform's key (AD_PLATFORM_ALIASES); reports show these names.
 *
 * Each mark is SourceMedium's connector mark for that platform, copied byte for byte into
 * public/platform-marks from the connector-assets-v1 contract (contracts/connector-assets-v1/icons.json
 * holds every mark's SHA-256). platform-marks.ts marks the platforms other reports name.
 */
const PLATFORMS = new Map<string, { label: string; mark?: string }>([
  ["meta_ads", { label: "Meta", mark: "meta-integration.svg" }],
  ["facebook_ads", { label: "Meta", mark: "meta-integration.svg" }],
  ["google_ads", { label: "Google", mark: "google-ads-integration.svg" }],
  // The warehouse publishes Pinterest and Microsoft Ads as `pinterest` and `microsoft_ads`; the `_ads` keys
  // after them are other spellings (the demo warehouse's `bing_ads`).
  ["pinterest", { label: "Pinterest", mark: "pinterest-integration.svg" }],
  ["pinterest_ads", { label: "Pinterest", mark: "pinterest-integration.svg" }],
  ["tiktok_ads", { label: "TikTok", mark: "tiktok-integration.svg" }],
  ["tiktok", { label: "TikTok", mark: "tiktok-integration.svg" }],
  // Names from SourceMedium's connector catalog.
  ["amazon_ads", { label: "Amazon Ads", mark: "amazon-ads-integration.svg" }],
  ["microsoft_ads", { label: "Microsoft Ads", mark: "bing-integration.svg" }],
  ["microsoft_advertising", { label: "Microsoft Ads", mark: "bing-integration.svg" }],
  ["bing_ads", { label: "Microsoft Ads", mark: "bing-integration.svg" }],
  ["applovin", { label: "AppLovin", mark: "applovin-integration.svg" }],
  ["impact", { label: "Impact Radius", mark: "impact-integration.svg" }],
  ["superfiliate", { label: "Superfiliate", mark: "superfiliate-integration.svg" }],
  ["shopmy", { label: "ShopMy", mark: "shopmy-integration.svg" }],
  ["adroll", { label: "AdRoll", mark: "adroll-integration.svg" }],
  ["awin", { label: "Awin", mark: "awin-integration.svg" }],
  ["chatgpt_ads", { label: "ChatGPT Ads", mark: "chatgpt-ads-integration.svg" }],
  ["criteo", { label: "Criteo", mark: "criteo-integration.svg" }],
  ["mntn", { label: "MNTN", mark: "mntn-integration.svg" }],
  ["outbrain", { label: "Outbrain", mark: "outbrain-integration.svg" }],
  ["pepperjam", { label: "Pepperjam", mark: "pepperjam-integration.svg" }],
  ["reddit", { label: "Reddit", mark: "reddit-integration.svg" }],
  ["snapchat", { label: "Snapchat", mark: "snapchat-integration.svg" }],
  ["taboola", { label: "Taboola", mark: "taboola-integration.svg" }],
  ["vibe", { label: "Vibe", mark: "vibe-integration.svg" }],
  ["x_ads", { label: "X Ads", mark: "x-integration.svg" }],
]);

/** Every published key above, for the check that each has its mark's file. */
export const AD_PLATFORM_KEYS: readonly string[] = [...PLATFORMS.keys()];

/**
 * Each other key a platform above is published under, with its first key: facebook_ads is meta_ads and
 * tiktok is tiktok_ads. Reports group, filter and link by the first key (AD_PLATFORM_SQL), so a store
 * that publishes both counts each campaign and creative once, as SourceMedium's Metabase dashboards do
 * by name.
 */
export const AD_PLATFORM_ALIASES: ReadonlyMap<string, string> = new Map(
  [...PLATFORMS].flatMap(([key, { label }]) => {
    const first = [...PLATFORMS].find(([, platform]) => platform.label === label)?.[0];
    return first && first !== key ? [[key, first] as const] : [];
  }),
);

/**
 * A platform key from outside the warehouse (a link, a saved view or comparison selection), as reports
 * group it: an older key reads as its platform's, so a link made before AD_PLATFORM_ALIASES returns the same
 * rows. Every parser of an ad platform parameter reads it through this.
 */
export function adPlatformKey(value: string): string {
  return AD_PLATFORM_ALIASES.get(value) ?? value;
}

/** A platform's display name; any other value, including `(unknown platform)`, shows as published. */
export function adPlatformLabel(value: string): string {
  return PLATFORMS.get(value)?.label ?? value;
}

/** The path of a platform's mark, or null for a value without one. */
export function adPlatformMark(value: string): string | null {
  const mark = PLATFORMS.get(value)?.mark;
  return mark ? `/platform-marks/${mark}` : null;
}
