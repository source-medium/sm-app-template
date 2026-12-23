import { expect, it } from "vitest";
import { AD_PLATFORM_SQL } from "./data/channel-sql";
import { AD_PLATFORM_ALIASES, adPlatformKey, adPlatformLabel, adPlatformMark } from "./ad-platforms";
import { parseAdPlatform } from "./filters";

it("names published ad platforms and shows any other value as published", () => {
  expect(["meta_ads", "facebook_ads", "google_ads", "pinterest_ads", "tiktok_ads"].map(adPlatformLabel)).toEqual([
    "Meta",
    "Meta",
    "Google",
    "Pinterest",
    "TikTok",
  ]);
  expect(["pinterest", "microsoft_ads", "chatgpt_ads", "x_ads"].map(adPlatformLabel)).toEqual([
    "Pinterest",
    "Microsoft Ads",
    "ChatGPT Ads",
    "X Ads",
  ]);
  for (const value of ["snapchat_ads", "(unknown platform)", "online_dtc", "constructor", "toString"]) {
    expect(adPlatformLabel(value)).toBe(value);
    expect(adPlatformMark(value)).toBeNull();
  }
});

it("reads a platform's other published key as its first one, as Metabase merges them by name", () => {
  // The key the warehouse publishes is the one kept, so its links and exports read as published.
  expect([...AD_PLATFORM_ALIASES]).toEqual([
    ["facebook_ads", "meta_ads"],
    ["pinterest_ads", "pinterest"],
    ["tiktok", "tiktok_ads"],
    ["microsoft_advertising", "microsoft_ads"],
    ["bing_ads", "microsoft_ads"],
  ]);
  for (const [alias, key] of AD_PLATFORM_ALIASES) {
    expect(adPlatformLabel(alias)).toBe(adPlatformLabel(key));
    expect(adPlatformKey(alias)).toBe(key);
  }
  for (const value of ["meta_ads", "snapchat_ads", "", "constructor"]) expect(adPlatformKey(value)).toBe(value);
  expect(AD_PLATFORM_SQL).toBe(
    "CASE source_system" +
      [...AD_PLATFORM_ALIASES].map(([alias, key]) => ` WHEN '${alias}' THEN '${key}'`).join("") +
      " ELSE COALESCE(source_system, '(unknown platform)') END",
  );
});

it("reads every ad platform parameter through one bound and the alias map", () => {
  expect(parseAdPlatform({ channel: "facebook_ads" }, "channel")).toBe("meta_ads");
  expect(parseAdPlatform({ view: "assets", channel: ["tiktok", "meta_ads"] }, "channel")).toBe("tiktok_ads");
  expect(parseAdPlatform({}, "channel")).toBeNull();
  expect(parseAdPlatform({ channel: "x".repeat(150) }, "channel")).toHaveLength(100);
});
