import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { formatLabel } from "./format";
import { MARKED_PLATFORMS, platformMark } from "./platform-marks";

/** Every value the warehouse publishes that names one platform with a mark. */
const PUBLISHED = [
  // Ad platforms (rpt_ad_performance_daily.source_system).
  ..."meta_ads google_ads tiktok amazon_ads microsoft_ads microsoft_advertising pinterest snapchat reddit".split(" "),
  ..."x_ads taboola outbrain chatgpt_ads criteo mntn vibe adroll awin pepperjam applovin impact shopmy".split(" "),
  "superfiliate",
  // Marketing channels.
  ..."meta google_search_non_brand bing pinterest".split(" "),
  ..."reddit snapchat taboola tiktok x_ads applovin".split(" "),
  // Journey tracking tools, marketplaces and help desks.
  ..."blotout elevar ga4 rudderstack snowplow snowplow_ga4 gorgias richpanel".split(" "),
  ..."amazon amazon_via_shopify tiktok_shop tiktok_shop_via_shopify walmart.com".split(" "),
];

it("marks every published value that names one platform, and nothing else", () => {
  for (const value of PUBLISHED) expect(platformMark(value), value).not.toBeNull();
  expect(platformMark("google_search_non_brand")).toBe("/platform-marks/google-ads-integration.svg");
  expect(platformMark("meta_ads")).toBe(platformMark("meta"));
  expect(platformMark("microsoft_ads")).toBe(platformMark("bing"));
  for (const value of [
    "email",
    "paid_social",
    "organic_search",
    // Brand search on Google or Microsoft.
    "brand_search",
    // Unpaid Google listings, so an Ads mark would claim an ad.
    "google_shopping_organic",
    "online_dtc",
    "shop_app",
    "(other)",
    "No signals",
    "facebook / cpc",
    "constructor",
    "",
    null,
    undefined,
  ])
    expect(platformMark(value), String(value)).toBeNull();
});

it("names a platform beside its mark as the platform writes it", () => {
  const codes = ["tiktok", "ga4", "rudderstack", "snowplow_ga4", "applovin", "youtube", "x_ads", "mntn", "adroll"];
  expect(codes.map(formatLabel)).toEqual([
    "TikTok",
    "GA4",
    "RudderStack",
    "Snowplow GA4",
    "AppLovin",
    "YouTube",
    "X Ads",
    // A channel the warehouse names after its platform reads as the ads table names that platform.
    "MNTN",
    "AdRoll",
  ]);
});

it("draws each mark from the connector-assets contract, byte for byte, and ships no other", () => {
  const manifest = JSON.parse(readFileSync("contracts/connector-assets-v1/icons.json", "utf8")) as {
    icons: Record<string, string>;
  };
  const shipped = readdirSync("public/platform-marks").sort();
  const drawn = [...new Set(MARKED_PLATFORMS.map((value) => platformMark(value)?.replace("/platform-marks/", "")))];
  expect(shipped).toEqual(drawn.sort());
  for (const file of shipped) {
    const digest = createHash("sha256")
      .update(readFileSync(join("public/platform-marks", file)))
      .digest("hex");
    expect(digest, file).toBe(manifest.icons[file]);
  }
});
