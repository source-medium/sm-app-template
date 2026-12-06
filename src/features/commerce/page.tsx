import { cache, Suspense } from "react";
import { AnchoredReportBody } from "@/components/patterns/anchored-report-body";
import { ReportPage } from "@/components/shell/report-page";
import { LoadingState } from "@/components/patterns/data-states";
import { DataRegion } from "@/components/patterns/data-region";
import { SectionBoundary } from "@/components/patterns/section-boundary";
import { SectionHeader } from "@/components/patterns/section-header";
import { CommerceWorklist } from "./worklist";
import type { ReportFilters, SearchParams } from "@/lib/filters";
import { modules, type CommerceModule } from "./modules";
import { getCommerceRows } from "./queries";

import { CommerceVisuals } from "./visuals";
const sections = {
  subscriptions: [
    "subscriptions",
    "subscriber-movement",
    "subscriber-cohorts",
    "first-renewal",
    "cancel-reasons",
    "mrr-exposure",
    "collections",
    "billing-queue",
    "cohort-value",
    "subscription-list",
  ],
  inventory: ["inventory-totals", "inventory", "inventory-locations", "stock-cover", "renewal-stock"],
  "customer-service": [
    "service-age",
    "customer-service",
    "ticket-arrivals",
    "closed-tickets",
    "support-history",
    "service-quality",
    "first-reply",
  ],
  fulfillment: ["fulfillment-age", "fulfillment", "fulfillment-history", "shipping-speed"],
  attribution: ["attribution", "model-comparison"],
} as const satisfies Record<string, readonly CommerceModule[]>;
/**
 * Reports that lead with live work. Their sections without a `date` (modules.ts) read the
 * current state, which the date range does not filter, so they come first, under their own heading.
 */
const currentFirst: ReadonlySet<keyof typeof sections> = new Set(["fulfillment", "customer-service"]);
/** One read per section and request, shared by the section and the report's whole-module empty check. */
const sectionRows = cache(
  (key: CommerceModule, storeId: string, from: string, to: string, timeZone: string, today: string) =>
    getCommerceRows(key, { storeId, range: { from, to } }, timeZone, today),
);
/** A section's relation as `warehouse.table()` and the dictionary take it, naming any dataset it declares. */
const relationOf = (key: CommerceModule) => {
  const section = modules[key];
  return "dataset" in section ? section.dataset + "." + section.table : section.table;
};
const rowsFor = (key: CommerceModule, { storeId, range }: ReportFilters, timeZone: string, today: string) =>
  sectionRows(key, storeId, range.from, range.to, timeZone, today);
const descriptions = {
  subscriptions: "Track active subscriptions, new starts and cancellations across the selected dates.",
  inventory: "Find the locations carrying stock and the items that have run out.",
  "customer-service": "Triage the current open queue, then compare ticket arrivals across the selected dates.",
  attribution: "Measure attribution coverage across all valid orders and compare published channel credit.",
  fulfillment:
    "Triage the current Shopify backlog, then review daily observations and shipping times for the selected dates.",
};
export function CommercePage({ module, params }: { module: keyof typeof sections; params: SearchParams }) {
  const report = modules[module];
  const panels: readonly CommerceModule[] = sections[module];
  const anchors =
    module === "subscriptions"
      ? {
          subscriptions: "Balances",
          "subscriber-cohorts": "Retention",
          "cancel-reasons": "Cancellations",
          "mrr-exposure": "Revenue",
          collections: "Collections",
        }
      : module === "inventory"
        ? { inventory: "Stock by item", "stock-cover": "Days of cover", "renewal-stock": "Renewal stock" }
        : undefined;
  return (
    <ReportPage
      title={report.title}
      description={descriptions[module]}
      pathname={`/${module}`}
      params={params}
      dates={panels.some((key) => Boolean(modules[key].date))}
      sources={panels
        .filter((key, i) => panels.findIndex((k) => relationOf(k) === relationOf(key)) === i)
        .map((key) => ({ relation: relationOf(key), scope: modules[key].heading }))}
      confirmEmpty={({ filters, timeZone, today }) =>
        Promise.all(panels.map((key) => rowsFor(key, filters, timeZone, today))).then(
          (results) => results.every(({ rows }) => !rows.length),
          () => false,
        )
      }
    >
      {({ filters, timeZone, today, missingSection }) => {
        // Start every section's read now, beside the availability check the body waits on.
        for (const key of panels) rowsFor(key, filters, timeZone, today).catch(() => undefined);
        const groups: { title?: string; caption?: string; keys: readonly CommerceModule[] }[] = currentFirst.has(module)
          ? [
              {
                title: "Right now",
                caption: "The current queue. The selected dates do not filter these sections.",
                keys: panels.filter((key) => !modules[key].date),
              },
              {
                title: "Selected period",
                caption: "These sections follow the selected dates.",
                keys: panels.filter((key) => modules[key].date),
              },
            ]
          : [{ keys: panels }];
        const last = groups.at(-1)?.keys.at(-1);
        return (
          <AnchoredReportBody>
            <div className="grid min-w-0 gap-x-5 gap-y-6 xl:grid-cols-12">
              {anchors && (
                <nav
                  aria-label={report.title + " report sections"}
                  className="flex flex-wrap gap-2 text-sm xl:col-span-12"
                >
                  {Object.entries(anchors).map(([id, title]) => (
                    <a
                      className="rounded-md border bg-card px-3 py-1.5 font-medium hover:bg-accent"
                      key={id}
                      href={"#" + id}
                    >
                      {title}
                    </a>
                  ))}
                </nav>
              )}
              {groups.map(({ title, caption, keys }, index) => [
                title && (
                  <div key={title} className={index ? "border-t pt-6 xl:col-span-12" : "xl:col-span-12"}>
                    <SectionHeader title={title} description={caption} />
                  </div>
                ),
                ...keys.map((key) => {
                  const section = modules[key];
                  return (
                    <section
                      id={key}
                      key={key}
                      className={
                        key === "ticket-arrivals" || key === "closed-tickets"
                          ? "min-w-0 xl:col-span-6"
                          : key === "inventory"
                            ? "min-w-0 xl:col-span-8"
                            : key === "inventory-locations"
                              ? "min-w-0 xl:col-span-4"
                              : "min-w-0 xl:col-span-12"
                      }
                    >
                      {/* Keyed by the filters: Next resets a caught error only on a new pathname, not new search params. */}
                      <SectionBoundary key={JSON.stringify(filters)} heading={section.heading}>
                        <Suspense fallback={<LoadingState variant="table" label="Loading report" />}>
                          <DataRegion
                            load={() => rowsFor(key, filters, timeZone, today)}
                            missing={missingSection?.(key, section.heading)}
                            heading={section.heading}
                            isEmpty={({ rows }) => !rows.length}
                            emptyMessage={
                              {
                                "subscriber-movement": "No qualifying records for this view.",
                                "subscriber-cohorts": "No completed cohort months are available.",
                                "cancel-reasons": "No qualifying records for this view.",
                                "mrr-exposure": "No current subscription balances with a reported currency.",
                                collections: "No qualifying records for this view.",
                                "billing-queue":
                                  "No failed charges from the last 30 days or with a retry ahead, and no charges scheduled in the next 30 days.",
                                "first-renewal": "No subscribers with a completed 90-day observation window.",
                                "cohort-value": "No qualifying records for this view.",
                                "stock-cover": "No matched variants with eligible stock.",
                                "renewal-stock":
                                  "No eligible subscriptions with a scheduled quantity in the next 30 days.",
                                "service-quality": "No qualifying records for this view.",
                                "closed-tickets": "No qualifying records for this view.",
                                "first-reply": "No customer-initiated tickets in this period.",
                                "model-comparison": "No qualifying records for this view.",
                                "fulfillment-history":
                                  "No daily observations were recorded for these dates. History starts with the first recorded snapshot.",
                                "support-history":
                                  "No daily observations were recorded for these dates. History starts with the first recorded snapshot.",
                                "shipping-speed": "No qualifying records for this view.",
                                "fulfillment-age": "No Shopify orders are awaiting fulfillment.",
                                "service-age": "The open ticket queue is clear.",
                                fulfillment: "No Shopify orders are awaiting fulfillment.",
                                "customer-service": "The open ticket queue is clear.",
                                "ticket-arrivals": "No tickets were created during these dates.",
                                subscriptions: "No subscription balances were published for these dates.",
                                "subscription-list": "No subscriptions were created during these dates.",
                                inventory: "No eligible stock positions were returned.",
                                "inventory-locations": "No locations have eligible stock positions.",
                                "inventory-totals": "No eligible stock positions were returned.",
                                attribution: "No eligible orders were found for these dates.",
                              }[key]
                            }
                            timestamp={timeZone}
                            showSampleTimestamp={key === last}
                          >
                            {({ rows, truncated }) => (
                              <CommerceVisuals section={key} rows={rows} range={filters.range} today={today}>
                                <CommerceWorklist section={key} rows={rows} truncated={truncated} />
                              </CommerceVisuals>
                            )}
                          </DataRegion>
                        </Suspense>
                      </SectionBoundary>
                    </section>
                  );
                }),
              ])}
            </div>
          </AnchoredReportBody>
        );
      }}
    </ReportPage>
  );
}
