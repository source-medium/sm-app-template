/**
 * The SQL each commerce section submits, captured from the real builders in
 * src/features/commerce/bigquery.ts through the fake BigQuery. The BigQuery
 * opt-in test and the offline DuckDB check (tests/test_commerce_sql.py) run
 * these exact statements, so neither keeps a copy of the app's SQL.
 */
import { assert } from "vitest";
import { getCommerceRows } from "@/features/commerce/queries";
import { modules, type CommerceModule } from "@/features/commerce/modules";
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
