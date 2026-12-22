import { AD_PLATFORM_KEYS, adPlatformMark } from "./ad-platforms";

/**
 * Marks for the platforms reports name outside ad delivery, keyed as the warehouse publishes them. A value
 * that is also an ad platform key (`reddit`, `tiktok`) has its mark there (ad-platforms.ts). Only a value that
 * names one platform is here: `email`, `paid_social` or `organic_search` do not, and a UTM tag is the
 * merchant's own text.
 */
const MARKS = new Map<string, string>([
  // Marketing channels. Google's two unpaid-inclusive values, brand_search (which takes organic visits) and
  // google_shopping_organic, carry no Ads mark.
  ["meta", "meta-integration.svg"],
  ["google_search_non_brand", "google-ads-integration.svg"],
  ["bing", "bing-integration.svg"],
  // Tools that record purchase journeys.
  ["blotout", "blotout-integration.svg"],
  ["elevar", "elevar-integration.svg"],
  ["ga4", "ga4-integration.svg"],
  ["rudderstack", "rudderstack-integration.svg"],
  ["snowplow", "snowplow-integration.svg"],
  ["snowplow_ga4", "snowplow-integration.svg"],
  // Marketplace sales channels. SourceMedium draws every Amazon connector alike.
  ["amazon", "amazon-ads-integration.svg"],
  ["amazon_via_shopify", "amazon-ads-integration.svg"],
  ["tiktok_shop", "tiktok-integration.svg"],
  ["tiktok_shop_via_shopify", "tiktok-integration.svg"],
  ["walmart.com", "walmart-marketplace-integration.svg"],
  // Help desks.
  ["gorgias", "gorgias-integration.svg"],
  ["richpanel", "richpanel-integration.svg"],
]);

/** Every value with a mark, for the check that each mark's file ships. */
export const MARKED_PLATFORMS: readonly string[] = [...AD_PLATFORM_KEYS, ...MARKS.keys()];

/** The path of the mark for a report's platform value, or null when it names no platform with one. */
export function platformMark(value: string | null | undefined): string | null {
  if (!value) return null;
  const mark = MARKS.get(value);
  return mark ? `/platform-marks/${mark}` : adPlatformMark(value);
}

/** Whether any name in a column or list has a mark, so the others keep its space and the names line up. */
export function hasPlatformMark(values: (string | null | undefined)[]): boolean {
  return values.some((value) => platformMark(value) !== null);
}
