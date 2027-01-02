import "server-only";
import { cache } from "react";

/** One report renders per request, so its sections find its check here instead of through every view's props. */
const holder = cache((): { missing: Promise<boolean> | null } => ({ missing: null }));

/** Called by the report frame before its body renders. */
export function setReportMissing(missing: Promise<boolean>): void {
  holder().missing = missing;
}

/**
 * Whether the whole view is confirmed missing, so its notice speaks for every
 * section. False at once outside a report that checks its data.
 */
export async function reportMissing(): Promise<boolean> {
  return (await holder().missing) ?? false;
}
