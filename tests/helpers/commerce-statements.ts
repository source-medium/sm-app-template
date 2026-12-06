/**
 * The SQL each commerce section submits, captured from the real builders in
 * src/features/commerce/bigquery.ts through the fake BigQuery. The BigQuery
 * opt-in test and the offline DuckDB check (tests/test_commerce_sql.py) run
 * these exact statements, so neither keeps a copy of the app's SQL.
 */
import { assert } from "vitest";
import { getCommerceRows, getWorklistOptions } from "@/features/commerce/queries";
import { modules, type CommerceModule } from "@/features/commerce/modules";
import { NO_VALUE, NO_WORKLIST_FILTERS, type WorklistFilters } from "@/features/commerce/worklist-filters";
import { documentedIn, goLive, isExperimentalLookup, rowsResponse } from "./live";

export type CommerceStatement = { query: string; parameters: string[] };

export async function commerceStatements(
  sections: readonly CommerceModule[] = Object.keys(modules) as CommerceModule[],
): Promise<Record<string, CommerceStatement>> {
  // The offline harness creates the experimental models in `sm_experimental`, as DemoCo's dictionary documents them.
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn("sm_experimental") : rowsResponse([], [])),
  });
  const filters = { storeId: "a", range: { from: "2020-01-01", to: "2020-01-31" } };
  const statements: Record<string, CommerceStatement> = {};
  for (const key of sections) {
    await getCommerceRows(key, filters, "America/New_York", filters.range.to);
    const submitted = fake.submitted().at(-1);
    assert.isDefined(submitted, key);
    statements[key] = { query: submitted.query, parameters: submitted.queryParameters.map((param) => param.name) };
  }
  return statements;
}

/** Filtered worklist reads and roster reads, keyed `<section>|<variant>`, for the same offline check. */
export const WORKLIST_VARIANTS = {
  "fulfillment|filtered": { status: "partial", age: "1-2-days", search: "10" },
  "fulfillment|age-unknown": { age: "age-unknown" },
  "fulfillment|oldest-band": { age: "90-plus-days" },
  "customer-service|filtered": { priority: "high", team: NO_VALUE, channel: "email", search: "refund" },
  "inventory|filtered": { location: NO_VALUE, sku: "SKU-1", search: "tote" },
} as const satisfies Record<string, Partial<WorklistFilters>>;

export async function worklistStatements(): Promise<Record<string, CommerceStatement>> {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  const filters = { storeId: "a", range: { from: "2020-01-01", to: "2020-01-31" } };
  const statements: Record<string, CommerceStatement> = {};
  const capture = (key: string) => {
    const submitted = fake.submitted().at(-1);
    assert.isDefined(submitted, key);
    statements[key] = { query: submitted.query, parameters: submitted.queryParameters.map((param) => param.name) };
  };
  for (const [key, variant] of Object.entries(WORKLIST_VARIANTS)) {
    const section = key.split("|")[0] as CommerceModule;
    await getCommerceRows(section, filters, "America/New_York", filters.range.to, {
      ...NO_WORKLIST_FILTERS,
      ...variant,
    });
    capture(key);
  }
  for (const worklist of ["customer-service", "inventory"] as const) {
    await getWorklistOptions(worklist, filters, filters.range.to);
    capture(worklist + "|options");
  }
  return statements;
}
