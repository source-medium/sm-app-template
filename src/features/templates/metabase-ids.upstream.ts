/** Only the upstream template promises the complete Metabase inventory. */
import { expect, it } from "vitest";
import { PRESETS } from "./presets";

it("keeps the IDs the Metabase template's Start here list uses", () => {
  expect(PRESETS.map((item) => item.id).sort()).toEqual(
    [
      "weekly-review",
      "monthly-review",
      "channel-contribution",
      "operating-scorecard",
      "paid-efficiency",
      "creative-spend",
      "creative-formats",
      "product-gainers",
      "product-profit",
      "refund-concentration",
      "cohort-health",
      "geography-mix",
      "store-portfolio",
      "subscription-health",
      "inventory-priorities",
      "fulfillment-queue",
      "support-queue",
      "attribution-mix",
    ].sort(),
  );
});
