import { formatInstant, formatLabel } from "@/lib/format";
import { liveReaders, type Family } from "./sql";

/** What each Live family reads, shown when a store has no source for it today. */
export const liveSourceNeeds: Record<Family, string> = {
  orders: "Needs Shopify connected in SourceMedium.",
  sessions: "Needs GA4 (BigQuery Export or Data API) or Audiense connected in SourceMedium.",
  ads: "Needs Meta Ads, Google Ads or TikTok Ads connected in SourceMedium.",
};

/** Where one family's reason resolves on another schedule: GA4 without its export can take hours to settle. */
const familyGuidance: Partial<Record<Family, Record<string, string>>> = {
  sessions: { not_yet_captured: "Today's first sessions can take several hours to arrive." },
};

/** What a viewer can expect, for the reasons that resolve on their own. */
const reasonGuidance: Record<string, string> = {
  not_yet_captured: "Today's first numbers arrive within the hour.",
  not_captured: "Waiting for this source's first hourly capture.",
  channel_outside_live: "Live doesn't include this channel's numbers. See them in a completed period.",
};

/** Why new and repeat customers' numbers alone have no value: their cards say it, and the rest of the section shows. */
const customerGuidance: Record<string, string> = {
  consumer_channels_only: "New and repeat customer numbers cover consumer channels only.",
  customers_unknown: "Today's orders don't say whether their customers are new or repeat.",
};

type StatusRow = { state: string; reason: string | null };

/** What a card says when its own number has no value, unlike its section's. */
export function liveCardReason(row: StatusRow | undefined): string | undefined {
  return row?.reason ? customerGuidance[row.reason] : undefined;
}

/** A family with no source today: its status line is the thing to act on. */
export function liveNeedsSource(row: StatusRow): boolean {
  return row.reason === "no_source";
}

/**
 * One family's status line: its state, then what to connect or what to expect. A stopped build
 * (`delayed`, from liveDelayedLine) brings no first numbers, so it replaces their promise.
 */
export function liveStatusLine(family: Family, row: StatusRow, delayed: string | null = null): string {
  const reason = liveNeedsSource(row)
    ? liveSourceNeeds[family]
    : row.reason === "not_yet_captured" && delayed
      ? delayed
      : row.reason && (familyGuidance[family]?.[row.reason] ?? reasonGuidance[row.reason] ?? formatLabel(row.reason));
  return reason ? `${formatLabel(row.state)} · ${reason}` : formatLabel(row.state);
}

/**
 * What marks a store's numbers when its hourly build or its delivery stopped: they still show,
 * dated by their capture. With none to show yet today, there is no time to give.
 */
export function liveDelayedLine(
  row: {
    state: string;
    table_built_at: { iso: string };
    captured_through: { iso: string } | null;
    store_timezone: string;
  },
  now = Date.now(),
): string | null {
  if (now - Date.parse(row.table_built_at.iso) <= liveReaders.policy.stale_after_seconds * 1000) return null;
  const latest =
    row.state === "ready" && row.captured_through
      ? `These are from ${formatInstant(row.captured_through.iso, row.store_timezone)}. `
      : "";
  return `Live numbers are delayed. ${latest}They resume with the next hourly update.`;
}

/** Empty-state message for a store's pacing section when no cumulative hourly rows are available. */
export function livePacingEmptyMessage(storeLabel: string, status: StatusRow, delayed: string | null = null): string {
  if (liveNeedsSource(status)) return `Live pacing for ${storeLabel} is unavailable. ${liveSourceNeeds.orders}`;
  if (status.reason === "not_yet_captured" && !delayed)
    return `Today's first hours for ${storeLabel} arrive within the hour.`;
  if (status.reason === "not_captured") return `Waiting for ${storeLabel}'s first hourly sales capture.`;
  if (status.state !== "ready" && status.state !== "partial") {
    return `Live pacing for ${storeLabel}: ${liveStatusLine("orders", status, delayed)}`;
  }
  return `Live pacing is unavailable for ${storeLabel} right now.`;
}
