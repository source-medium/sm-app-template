/**
 * Live mode in a unit test: a complete configuration with a generated key,
 * an authenticated request, and the fake BigQuery standing in for Google.
 * Exercises requireViewer, the token exchange, the REST client, and the
 * decoders exactly as a deployed app does. tests/helpers/setup-server.ts, a
 * setup file for every server test, reads `requestHeaders` as the request's
 * headers and resets it after each test.
 */
import { expect, vi } from "vitest";
import { createFakeBigQuery, JOB, type FakeBigQueryScript, type FakeCall } from "../fake-bigquery/fake-bigquery";
import { liveEnv, makeServiceAccountKey, TEST_JOB_PROJECT, TEST_PASSWORD } from "./service-account";

export const requestHeaders = { current: new Headers() };

export async function goLive(script: FakeBigQueryScript) {
  const key = await makeServiceAccountKey(TEST_JOB_PROJECT, Math.random().toString(16).slice(2, 10));
  for (const [name, value] of Object.entries(liveEnv(key))) vi.stubEnv(name, value ?? "");
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  const fake = createFakeBigQuery(script);
  vi.stubGlobal("fetch", fake.fetch);
  return fake;
}

/** At least one query reached the fake, and every one filters by `@store_id` bound to `storeId`. */
export function expectEveryQueryScopedTo(fake: ReturnType<typeof createFakeBigQuery>, storeId: string) {
  const queries = fake.submitted();
  expect(queries.length).toBeGreaterThan(0);
  for (const body of queries) {
    expect(body.query).toContain("sm_store_id = @store_id");
    expect(body.queryParameters).toContainEqual({
      name: "store_id",
      parameterType: { type: "STRING" },
      parameterValue: { value: storeId },
    });
  }
}

/** A jobs.query response carrying `rows` (objects) in BigQuery's f/v wire format. */
export function rowsResponse(
  fields: { name: string; type: string }[],
  rows: Record<string, string | null>[],
  extra: Record<string, unknown> = {},
) {
  return Response.json({
    jobReference: JOB,
    jobComplete: true,
    schema: { fields: fields.map((field) => ({ ...field, mode: "NULLABLE" })) },
    rows: rows.map((row) => ({ f: fields.map((field) => ({ v: row[field.name] ?? null })) })),
    totalBytesBilled: "1048576",
    ...extra,
  });
}

/** The store list's columns (dim_stores), and one unnamed store in `timeZone`. */
export const ROSTER_FIELDS = [
  "sm_store_id",
  "store_name",
  "brand_name",
  "store_timezone",
  "store_currency_code",
  "store_url",
  "store_logo_url",
].map((name) => ({
  name,
  type: "STRING",
}));
export const storeRow = (id: string, timeZone: string | null = "America/New_York", currency: string | null = null) => ({
  sm_store_id: id,
  store_name: null,
  store_url: null,
  store_logo_url: null,
  brand_name: null,
  store_timezone: timeZone,
  store_currency_code: currency,
});

/**
 * Answers the store list with `storeIds`, each in `timeZone` and `currency`,
 * and every other query with `submit`. Pages and exports read the store's
 * time zone before their dates, unless this server already knows it.
 */
export function withStores(
  submit: NonNullable<FakeBigQueryScript["submit"]>,
  storeIds = ["store-1"],
  timeZone: string | null = "America/New_York",
  currency: string | null = null,
): NonNullable<FakeBigQueryScript["submit"]> {
  return (call, signal) =>
    isStoreList(call)
      ? rowsResponse(
          ROSTER_FIELDS,
          storeIds.map((id) => storeRow(id, timeZone, currency)),
        )
      : submit(call, signal);
}

export const isStoreList = (call: FakeCall) =>
  (call.body as { labels?: Record<string, string> }).labels?.sm_query === "store_roster";

/** The data dictionary's lookup of the experimental models' dataset (catalog.server.ts experimentalDataset). */
export const isExperimentalLookup = (call: FakeCall) =>
  (call.body as { labels?: Record<string, string> }).labels?.sm_query === "experimental_dataset";

/** The lookup's answer: the dictionary documents the experimental models in each of `datasets`. */
export const documentedIn = (...datasets: string[]) =>
  rowsResponse(
    [{ name: "dataset_name", type: "STRING" }],
    datasets.map((dataset_name) => ({ dataset_name })),
  );
