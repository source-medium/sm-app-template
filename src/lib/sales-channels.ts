/**
 * The sm_channel values SourceMedium counts as valid orders, in the catalog's order
 * (dashboard-metrics-v1). walmart.com and target.com are published with the dot. Summary
 * relations also publish draft_orders, exchanged, excluded and *_via_shopify rows: they are not
 * sales, and *_via_shopify repeats orders already counted in their direct channel.
 */
export const VALID_SALES_CHANNELS: readonly string[] = [
  "online_dtc",
  "amazon",
  "retail",
  "wholesale",
  "tiktok_shop",
  "walmart.com",
  "target.com",
  "ebay",
  "etsy",
  "shopify_marketplace_connect_unknown_marketplace",
];

export function isValidSalesChannel(channel: string | null): boolean {
  return channel !== null && VALID_SALES_CHANNELS.includes(channel);
}

/**
 * The choices a business report's sales-channel selector offers: the valid channels only.
 * Draft, exchanged, excluded and *_via_shopify rows are not sales; a link that names one
 * still applies it and shows it as applied.
 */
export function sellingChannels(channels: readonly string[]): string[] {
  return channels.filter(isValidSalesChannel);
}
