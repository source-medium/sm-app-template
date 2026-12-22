import { existsSync } from "node:fs";

/** A report can still be opened directly when it is hidden from the menu. */
export function hasReportPage(route: string) {
  return existsSync(new URL(`../../src/app/(app)${route}/page.tsx`, import.meta.url));
}
