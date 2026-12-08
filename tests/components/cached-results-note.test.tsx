import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CachedResultsNote } from "@/components/patterns/cached-results-note";
import type { CacheProvenance } from "@/lib/data/request-context";

const viewer = vi.hoisted(() => ({
  mode: "live",
  provenance: { oldestQueriedAt: null, servedFromCache: 0 } as CacheProvenance,
}));
vi.mock("@/lib/auth/require-viewer", () => ({
  requireViewer: async () => ({
    mode: viewer.mode,
    request: { id: "r", bypassCache: false, provenance: viewer.provenance },
  }),
}));

beforeEach(() => {
  viewer.mode = "live";
  viewer.provenance = { oldestQueriedAt: null, servedFromCache: 0 };
});

it("says how old the oldest numbers behind a missing-data notice may be", async () => {
  viewer.provenance = { oldestQueriedAt: "2026-10-06T02:00:00.000Z", servedFromCache: 3 };
  render(<>{await CachedResultsNote({ timeZone: "America/New_York" })}</>);
  expect(screen.getByText(/Some numbers are from/)).toHaveTextContent("Oct 5, 2026, 10:00:00 PM EDT");
});

it("counts the cached configuration a missing-data notice may rest on, such as a report's columns", async () => {
  viewer.provenance = {
    oldestQueriedAt: "2026-10-06T03:00:00.000Z",
    oldestConfigurationQueriedAt: "2026-10-06T02:00:00.000Z",
    servedFromCache: 2,
  };
  render(<>{await CachedResultsNote({ timeZone: "America/New_York" })}</>);
  expect(screen.getByText(/Some numbers are from/)).toHaveTextContent("Oct 5, 2026, 10:00:00 PM EDT");
});

it.each([
  ["no cached result served this request", "live"],
  ["sample data", "sample"],
])("adds nothing for %s", async (_, mode) => {
  viewer.mode = mode;
  viewer.provenance = { oldestQueriedAt: mode === "sample" ? "2026-10-06T02:00:00.000Z" : null, servedFromCache: 0 };
  expect(await CachedResultsNote({ timeZone: "UTC" })).toBeNull();
});
