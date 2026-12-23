import { expect, it } from "vitest";
import { relatedAttributionReports } from "@/lib/attribution-reports";
import { appConfig } from "@/app.config";

const hasJourneys = appConfig.nav.some((item) => item.href === "/attribution");
const params = {
  store: "s1",
  from: "2026-09-01",
  to: "2026-09-28",
  dimension: "campaign",
  min: "2",
  cohort: "All online",
};

it("lists the group's other installed reports, each with what it answers", () => {
  const related = relatedAttributionReports("/attribution-health", params);
  expect(related.map((report) => report.label)).toEqual(
    hasJourneys ? ["Multi-touch attribution", "Order journeys"] : ["Multi-touch attribution"],
  );
  for (const report of related) {
    expect(report.answers.length).toBeGreaterThan(0);
    // A phrase, never a sentence.
    expect(report.answers).not.toMatch(/[.—]/);
  }
});

it("carries the breakdown between models and Health without model depth or journey cohorts", () => {
  const shared = "store=s1&from=2026-09-01&to=2026-09-28";
  const [health, journeys] = relatedAttributionReports("/multi-touch-attribution", params, "campaign");
  expect(health?.href).toBe(`/attribution-health?${shared}&dimension=campaign`);
  expect(journeys?.href).toBe(hasJourneys ? `/attribution?${shared}` : undefined);
  const [credit] = relatedAttributionReports("/attribution-health", params, "campaign");
  expect(credit?.href).toBe(`/multi-touch-attribution?${shared}&dimension=campaign`);
  // Without a breakdown to carry, and from Order journeys, the links keep only the store and dates.
  expect(relatedAttributionReports("/attribution-health", params)[0]?.href).toBe(`/multi-touch-attribution?${shared}`);
  expect(relatedAttributionReports("/attribution", params).map((report) => report.href)).toEqual([
    `/multi-touch-attribution?${shared}`,
    `/attribution-health?${shared}`,
  ]);
});

it("only carries applied order filters between models and Health", () => {
  const scoped = {
    ...params,
    direct: "only",
    subscription: "recurring",
    survey: "A & B",
    reason: "untagged",
    view: "compare",
  };
  const [health, journeys] = relatedAttributionReports("/multi-touch-attribution", scoped, "campaign");
  const [models] = relatedAttributionReports("/attribution-health", scoped, "campaign");
  for (const report of [health, models]) {
    const url = new URL(report?.href ?? "", "https://example.test");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      store: params.store,
      from: params.from,
      to: params.to,
      dimension: "campaign",
      direct: "only",
      subscription: "recurring",
      renewals: "include",
      survey: "A & B",
    });
  }
  for (const report of [...(hasJourneys ? [journeys] : []), ...relatedAttributionReports("/attribution", scoped)]) {
    expect(report?.href.split("?")[1]).toBe("store=s1&from=2026-09-01&to=2026-09-28");
  }
});
