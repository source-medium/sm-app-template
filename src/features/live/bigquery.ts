import "server-only";
import { cache } from "react";
import { requireViewer } from "@/lib/auth/require-viewer";
import { StoreAccessError, assertStoreAccess } from "@/lib/auth/store-access";
import { loadStores } from "@/lib/data/stores.server";
import { MAX_STORES } from "@/lib/data/store-roster.server";
import { decodeRows } from "@/lib/data/decode";
import { LiveRow, PacingRow, MerRow, StatusRow } from "./rows";
import { reader, relations, liveContract, type Family } from "./sql";
import { CACHE_POLICY } from "@/lib/data/query-cache";

// Request-local status is deliberately uncached across requests. It fences the
// 60-second data cache with current publication/configuration and store scope.
const scope = cache(async (storeId: string | null) => {
  const access = await requireViewer({ live: true, ...(storeId === null ? {} : { storeId }) });
  if (storeId === null && access.storeId !== null) throw new StoreAccessError();
  const stores = (await loadStores()).filter((store) => storeId === null || store.id === storeId);
  const params = [
    { name: "store_ids", type: "STRING" as const, value: JSON.stringify(stores.map((store) => store.id)) },
    ...(storeId === null ? [] : [{ name: "store_id", type: "STRING" as const, value: storeId }]),
  ];
  const { warehouse } = access;
  const status = await warehouse.query({
    name: "live_scope",
    maxRows: MAX_STORES,
    params,
    sql: `SELECT smcid, IF(COUNTIF(state != 'disabled') > 0, 'enabled', 'disabled') AS state,
      STRING_AGG(DISTINCT publication_version ORDER BY publication_version) AS publication_version,
      STRING_AGG(DISTINCT configuration_revision ORDER BY configuration_revision) AS configuration_revision FROM ${warehouse.table("rpt_live_status")}
      WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)) AND date = CURRENT_DATE(reporting_timezone) GROUP BY smcid`,
  });
  const rows = decodeRows(StatusRow, status.rows, "rpt_live_status");
  const included = new Set(rows.filter((row) => row.state !== "disabled").map((row) => row.smcid));
  const version = JSON.stringify(
    rows.map((row) => [row.smcid, row.state, row.publication_version, row.configuration_revision]).sort(),
  );
  return { warehouse, stores, params, version, excluded: stores.filter((store) => !included.has(store.id)) };
});

export async function queryLiveFamily(storeId: string | null, family: Family, channels: string[]) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  const { warehouse } = selected;
  const status = `(SELECT * FROM ${warehouse.table("rpt_live_status")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const metrics = `(SELECT * FROM ${warehouse.table(relations[family])} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const daily = reader(`reader_${family}`, { status, metrics });
  const summary = reader(`reader_summary_${family}`, { daily: "daily" });
  const result = await warehouse.query({
    name: `live_${family}`,
    cache: CACHE_POLICY.live,
    maxRows: MAX_STORES,
    sql: `WITH daily AS (${daily}) SELECT * FROM (${summary}) WHERE date = CURRENT_DATE(reporting_timezone)`,
    params: [
      ...selected.params,
      { name: "channels", type: "STRING", value: JSON.stringify(channels) },
      { name: "live_revision", type: "STRING", value: liveContract.digest + selected.version },
    ],
  });
  return {
    rows: decodeRows(LiveRow, result.rows, relations[family]),
    stores: selected.stores,
    excluded: selected.excluded,
  };
}

export async function queryLivePacing(storeId: string | null, channels: string[], daysAgo: number) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  const { warehouse } = selected;
  const status = `(SELECT * FROM ${warehouse.table("rpt_live_status")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const orders =
    daysAgo === 0
      ? `(SELECT * FROM ${warehouse.table("rpt_live_orders_hourly")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`
      : `(SELECT * FROM ${warehouse.table("obt_orders")} WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const sql = reader(daysAgo === 0 ? "reader_pacing_live_hourly" : "reader_pacing_core_hourly", { status, orders });
  const result = await warehouse.query({
    name: daysAgo === 0 ? "live_pacing" : "live_settled_pacing",
    cache: CACHE_POLICY.live,
    maxRows: MAX_STORES * 25,
    sql,
    params: [
      ...selected.params,
      { name: "channels", type: "STRING", value: JSON.stringify(channels) },
      { name: "days_ago", type: "INT64", value: daysAgo },
      { name: "live_revision", type: "STRING", value: liveContract.digest + selected.version },
    ],
  });
  return {
    rows: decodeRows(PacingRow, result.rows, daysAgo === 0 ? relations.orders : "obt_orders"),
    stores: selected.stores,
  };
}

export async function queryLiveMer(storeId: string | null, channels: string[]) {
  const access = await requireViewer({ live: true });
  if (storeId !== null) assertStoreAccess(access.storeId, storeId);
  const selected = await scope(storeId);
  const { warehouse } = selected;
  const status = `(SELECT * FROM ${warehouse.table("rpt_live_status")} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const orders = `(SELECT * FROM ${warehouse.table(relations.orders)} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const ads = `(SELECT * FROM ${warehouse.table(relations.ads)} WHERE smcid IN UNNEST(JSON_VALUE_ARRAY(@store_ids)))`;
  const sql = `WITH sales AS (${reader("reader_orders", { status, metrics: orders })}),
    ads AS (${reader("reader_ads", { status, metrics: ads })}), ratios AS (${reader("reader_mer", { sales: "sales", ads: "ads" })})
    SELECT ratios.* FROM ratios JOIN sales USING(smcid,date) WHERE ratios.date = CURRENT_DATE(sales.reporting_timezone)`;
  const result = await warehouse.query({
    name: "live_mer",
    cache: CACHE_POLICY.live,
    maxRows: MAX_STORES,
    sql,
    params: [
      ...selected.params,
      { name: "channels", type: "STRING", value: JSON.stringify(channels) },
      { name: "live_revision", type: "STRING", value: liveContract.digest + selected.version },
    ],
  });
  return { rows: decodeRows(MerRow, result.rows, "rpt_live_status"), stores: selected.stores };
}
