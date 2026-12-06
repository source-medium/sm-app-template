/**
 * The published warehouse metadata: the data dictionary (one store's view
 * of each relation's columns) and the semantic metric catalog (store-free).
 * Both are optional inputs; a custom page can query any relation the app can
 * reach without a catalog entry.
 *
 * A metric's `calculation` is documentation of SourceMedium's definition,
 * not executable SQL. Never paste it into a query.
 */
import "server-only";
import { z } from "zod";
import { bq, decodeRows } from "./decode";
import { CACHE_POLICY } from "./query-cache";
import type { Warehouse } from "./warehouse.server";

export const DICTIONARY = "dim_data_dictionary";
export const METRIC_CATALOG = "dim_semantic_metric_catalog";

const DictionaryRow = z.object({
  column_name: bq.string(),
  data_type: bq.string().nullable(),
  column_description: bq.string().nullable(),
  table_description: bq.string().nullable(),
});

const DatasetRow = z.object({ dataset_name: bq.string().nullable() });

const MetricRow = z.object({
  metric_name: bq.string(),
  metric_label: bq.string().nullable(),
  metric_description: bq.string().nullable(),
  calculation: bq.string().nullable(),
});

export type DictionaryEntry = z.output<typeof DictionaryRow>;
export type CatalogMetric = z.output<typeof MetricRow>;

/**
 * One relation's documented columns, as published for one store: at most
 * `limit` rows. To detect a longer list, ask for one more than you show, as
 * the data-dictionary route does. None when the relation's dataset is undocumented.
 */
export async function readDictionary(
  warehouse: Warehouse,
  storeId: string,
  relation: string,
  limit = 500,
  signal?: AbortSignal,
): Promise<DictionaryEntry[]> {
  const identity = await dictionaryIdentity(warehouse, storeId, relation, signal);
  if (!identity) return [];
  const [dataset, table] = identity;
  const result = await warehouse.query(
    {
      name: "data_dictionary",
      cache: CACHE_POLICY.catalog,
      maxRows: limit,
      sql: `
      SELECT column_name, data_type, column_description, table_description
      FROM ${warehouse.table(DICTIONARY, "metadata")}
      WHERE sm_store_id = @store_id AND table_name = @relation AND dataset_name = @dataset
      ORDER BY column_name
      LIMIT @limit`,
      params: [
        { name: "store_id", type: "STRING", value: storeId },
        { name: "relation", type: "STRING", value: table },
        { name: "dataset", type: "STRING", value: dataset },
        { name: "limit", type: "INT64", value: limit },
      ],
    },
    { signal },
  );
  return decodeRows(DictionaryRow, result.rows, DICTIONARY);
}

/** At most `limit` metrics. The metric catalog has no store column; do not filter it by store. */
export async function readMetricCatalog(warehouse: Warehouse, limit = 500): Promise<CatalogMetric[]> {
  const result = await warehouse.query({
    name: "metric_catalog",
    maxRows: limit,
    sql: `
      SELECT metric_name, metric_label, metric_description, calculation
      FROM ${warehouse.table(METRIC_CATALOG, "metadata")}
      ORDER BY metric_name
      LIMIT @limit`,
    params: [{ name: "limit", type: "INT64", value: limit }],
  });
  return decodeRows(MetricRow, result.rows, METRIC_CATALOG);
}

/**
 * The dataset SourceMedium publishes an experimental model in, as the data dictionary
 * documents it: the single `dataset_name` listed for `table`, or null when the dictionary
 * lists none or several. Its name follows the tenant and lane, not the transformed
 * dataset, so it is read, never derived. A failed read throws.
 */
export async function experimentalDataset(
  warehouse: Warehouse,
  storeId: string,
  table: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const result = await warehouse.query(
    {
      name: "experimental_dataset",
      cache: CACHE_POLICY.catalog,
      maxRows: 2,
      // Store-free: the store parameter satisfies a fixed-store deployment's check only.
      sql: `
      SELECT DISTINCT dataset_name FROM ${warehouse.table(DICTIONARY, "metadata")}
      WHERE table_name = @table
      ORDER BY dataset_name
      LIMIT 2`,
      params: [
        { name: "store_id", type: "STRING", value: storeId },
        { name: "table", type: "STRING", value: table },
      ],
    },
    { signal },
  );
  const datasets = decodeRows(DatasetRow, result.rows, DICTIONARY).map((row) => row.dataset_name);
  return datasets.length === 1 ? (datasets[0] ?? null) : null;
}

/**
 * A source as the data dictionary identifies it: `[dataset, table]`. The browser's source
 * is always a bound dictionary value, never a warehouse identifier. `experimental.obt_…`
 * resolves through experimentalDataset(), and is null when the dictionary documents no
 * single dataset for it; any other role or dataset resolves through `table()`.
 */
export async function dictionaryIdentity(
  warehouse: Warehouse,
  storeId: string,
  relation: string,
  signal?: AbortSignal,
): Promise<[string, string] | null> {
  if (!/^(?:[A-Za-z0-9_]{1,200}\.)?[A-Za-z0-9_]{1,200}$/.test(relation)) throw new Error("Invalid dictionary source");
  const [role, name] = relation.includes(".") ? relation.split(".") : [null, relation];
  if (role === "experimental" && name) {
    const dataset = await experimentalDataset(warehouse, storeId, name, signal);
    return dataset === null ? null : [dataset, name];
  }
  const [dataset, table] = warehouse.table(relation).replaceAll("`", "").split(".").slice(-2);
  if (!dataset || !table) throw new Error("Warehouse dataset unavailable");
  return [dataset, table];
}
