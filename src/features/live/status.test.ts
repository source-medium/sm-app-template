import { expect, it } from "vitest";
import { liveCardReason, liveDelayedLine, liveNeedsSource, livePacingEmptyMessage, liveStatusLine } from "./status";
import { liveReaders } from "./sql";

it("says what to connect when a Live family has no source", () => {
  expect(liveStatusLine("sessions", { state: "unavailable", reason: "no_source" })).toBe(
    "Unavailable · Needs GA4 (BigQuery Export or Data API) or Audiense connected in SourceMedium.",
  );
  expect(liveStatusLine("ads", { state: "unavailable", reason: "no_source" })).toBe(
    "Unavailable · Needs Meta Ads, Google Ads or TikTok Ads connected in SourceMedium.",
  );
});

it("says what to expect for reasons that resolve on their own", () => {
  expect(liveStatusLine("orders", { state: "unavailable", reason: "not_yet_captured" })).toBe(
    "Unavailable · Today's first numbers arrive within the hour.",
  );
  expect(liveStatusLine("sessions", { state: "unavailable", reason: "not_yet_captured" })).toBe(
    "Unavailable · Today's first sessions can take several hours to arrive.",
  );
  expect(liveStatusLine("sessions", { state: "unavailable", reason: "not_captured" })).toBe(
    "Unavailable · Waiting for this source's first hourly capture.",
  );
});

it("says where to find the numbers of a channel Live has no source for", () => {
  const amazon = { state: "unavailable", reason: "channel_outside_live" };
  expect(liveStatusLine("orders", amazon)).toBe(
    "Unavailable · Live doesn't include this channel's numbers. See them in a completed period.",
  );
  expect(livePacingEmptyMessage("Store A", amazon)).toBe(
    "Live pacing for Store A: Unavailable · Live doesn't include this channel's numbers. See them in a completed period.",
  );
});

it("says on the card why new and repeat customers' numbers alone have no value", () => {
  expect(liveCardReason({ state: "unavailable", reason: "customers_unknown" })).toBe(
    "Today's orders don't say whether their customers are new or repeat.",
  );
  expect(liveCardReason({ state: "unavailable", reason: "consumer_channels_only" })).toBe(
    "New and repeat customer numbers cover consumer channels only.",
  );
  // The section's own line covers the rest.
  expect(liveCardReason({ state: "unavailable", reason: "not_yet_captured" })).toBeUndefined();
  expect(liveCardReason({ state: "ready", reason: null })).toBeUndefined();
});

it("has words for every reason the readers give", () => {
  for (const reason of liveReaders.policy.reader_reasons) {
    const row = { state: "unavailable", reason };
    expect(liveCardReason(row) ?? liveStatusLine("orders", row), reason).toMatch(/\.$/);
  }
});

it("calls a build that stopped before today's first numbers delayed, not about to arrive", () => {
  const waiting = { state: "unavailable", reason: "not_yet_captured" };
  const delayed = "Live numbers are delayed. They resume with the next hourly update.";
  for (const family of ["orders", "sessions", "ads"] as const)
    expect(liveStatusLine(family, waiting, delayed)).toBe(`Unavailable · ${delayed}`);
  expect(livePacingEmptyMessage("Store A", waiting, delayed)).toBe(`Live pacing for Store A: Unavailable · ${delayed}`);
  // A missing source stays the thing to act on.
  expect(liveStatusLine("orders", { state: "unavailable", reason: "no_source" }, delayed)).toBe(
    "Unavailable · Needs Shopify connected in SourceMedium.",
  );
});

it("names any other reason, and a ready family by its state alone", () => {
  expect(liveStatusLine("ads", { state: "degraded", reason: "account_timezone_unaligned" })).toBe(
    "Degraded · Account timezone unaligned",
  );
  expect(liveStatusLine("orders", { state: "ready", reason: null })).toBe("Ready");
});

it("marks only a family with no source as needing one", () => {
  expect(liveNeedsSource({ state: "unavailable", reason: "no_source" })).toBe(true);
  expect(liveNeedsSource({ state: "unavailable", reason: "not_yet_captured" })).toBe(false);
  expect(liveNeedsSource({ state: "ready", reason: null })).toBe(false);
});

it("explains empty pacing accurately for each orders state", () => {
  expect(livePacingEmptyMessage("Store A", { state: "unavailable", reason: "no_source" })).toBe(
    "Live pacing for Store A is unavailable. Needs Shopify connected in SourceMedium.",
  );
  expect(livePacingEmptyMessage("Store A", { state: "unavailable", reason: "not_yet_captured" })).toBe(
    "Today's first hours for Store A arrive within the hour.",
  );
  expect(livePacingEmptyMessage("Store A", { state: "unavailable", reason: "not_captured" })).toBe(
    "Waiting for Store A's first hourly sales capture.",
  );
  expect(livePacingEmptyMessage("Store A", { state: "degraded", reason: "partial_hours" })).toBe(
    "Live pacing for Store A: Degraded · Partial hours",
  );
  expect(livePacingEmptyMessage("Store A", { state: "ready", reason: null })).toBe(
    "Live pacing is unavailable for Store A right now.",
  );
});

it("marks numbers delayed once their build is over three hours old, with the time they are from", () => {
  const row = {
    state: "ready",
    table_built_at: { iso: "2026-12-15T18:42:00.000Z" },
    captured_through: { iso: "2026-12-15T18:30:00.000Z" },
    store_timezone: "America/New_York",
  };
  expect(liveDelayedLine(row, Date.parse("2026-12-15T21:42:00.000Z"))).toBeNull();
  const late = Date.parse("2026-12-15T21:43:00.000Z");
  expect(liveDelayedLine(row, late)).toBe(
    "Live numbers are delayed. These are from Dec 15, 2026, 1:30 PM EST. They resume with the next hourly update.",
  );
  // Captured before midnight, the build holds no numbers of today to date.
  for (const none of [{ captured_through: null }, { state: "unavailable" }])
    expect(liveDelayedLine({ ...row, ...none }, late)).toBe(
      "Live numbers are delayed. They resume with the next hourly update.",
    );
});
