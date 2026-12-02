import { expect, it, vi } from "vitest";
import { requireViewer } from "@/lib/auth/require-viewer";
import { dictionaryIdentity, readDictionary } from "@/lib/data/catalog.server";
import type { SubmittedQuery } from "../fake-bigquery/fake-bigquery";
import { documentedIn, goLive, isExperimentalLookup, rowsResponse } from "../helpers/live";

const JOURNEYS = "experimental.obt_purchase_journeys_with_mta_models";

/** Live mode whose data dictionary documents the experimental models in each of `datasets`. */
async function documenting(...datasets: string[]) {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(...datasets) : rowsResponse([], [])),
  });
  const { warehouse } = await requireViewer({ live: true });
  return { fake, warehouse };
}

it("names a relation by the dataset its role resolves to, as the data dictionary lists it", async () => {
  const { warehouse } = await documenting("sm_experimental");
  expect(await dictionaryIdentity(warehouse, "a", "obt_orders")).toEqual(["sm_transformed_v2", "obt_orders"]);
  expect(await dictionaryIdentity(warehouse, "a", "metadata.dim_data_dictionary")).toEqual([
    "sm_metadata",
    "dim_data_dictionary",
  ]);
  expect(await dictionaryIdentity(warehouse, "a", "customized_views.my_table")).toEqual([
    "customized_views",
    "my_table",
  ]);
  await expect(dictionaryIdentity(warehouse, "a", "a.b.c")).rejects.toThrow();
});

it("reads the experimental dataset from the data dictionary, never from the transformed dataset's name", async () => {
  vi.stubEnv("SM_TRANSFORMED_DATASET_ID", "acme_sm_transformed_v2");
  const { fake, warehouse } = await documenting("tenant_lane_b_experimental");
  expect(await dictionaryIdentity(warehouse, "a", JOURNEYS)).toEqual([
    "tenant_lane_b_experimental",
    "obt_purchase_journeys_with_mta_models",
  ]);
  const [lookup] = fake.submitted() as SubmittedQuery[];
  // Store-free, as the Metabase template reads it; the store parameter satisfies a fixed-store app.
  expect(lookup?.query).toContain("FROM `sm-demotenant.sm_metadata.dim_data_dictionary`");
  expect(lookup?.query).not.toContain("sm_store_id");
  expect(lookup?.queryParameters).toContainEqual({
    name: "table",
    parameterType: { type: "STRING" },
    parameterValue: { value: "obt_purchase_journeys_with_mta_models" },
  });
});

it.each([["none"], ["several", "sm_experimental", "acme_sm_experimental"]])(
  "has no experimental identity when the dictionary documents %s of its datasets",
  async (_, ...datasets) => {
    const { fake, warehouse } = await documenting(...datasets);
    expect(await dictionaryIdentity(warehouse, "a", JOURNEYS)).toBeNull();
    // The data dictionary route reads no guessed dataset: it lists no fields.
    expect(await readDictionary(warehouse, "a", JOURNEYS)).toEqual([]);
    expect(fake.submitted().filter((query) => !query.labels.sm_query?.startsWith("experimental"))).toEqual([]);
  },
);
