/**
 * The query cache inside the Warehouse: what it serves, what it never stores,
 * and how a refresh bypasses it. Runs in Node and workerd through the real
 * requireViewer(), REST client and fake BigQuery.
 */
import LayoutDashboard from "lucide-react/icons/layout-dashboard";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import { goLive, requestHeaders, ROSTER_FIELDS, rowsResponse, storeRow, withStores } from "../helpers/live";
import { googleError, type SubmittedQuery } from "../fake-bigquery/fake-bigquery";
import { requireViewer } from "@/lib/auth/require-viewer";
import { CACHE_MAX_ENTRY_BYTES, CACHE_POLICY } from "@/lib/data/query-cache";
import {
  cachedQuery,
  cacheKey,
  queryCacheTiers,
  resetQueryCache,
  setQueryCacheEnabled,
  setQueryCacheStore,
  type CacheStore,
} from "@/lib/data/query-cache.server";
import { loadModuleAvailability } from "@/lib/data/module-readiness.server";
import { newRequestContext } from "@/lib/data/request-context";
import { appConfig } from "@/app.config";
import { requestRefresh } from "@/lib/refresh";
import { resolveReportStore } from "@/lib/data/stores.server";
import { setLogEmitter, type LogEvent } from "@/lib/data/log";
import { WarehouseError } from "@/lib/data/warehouse-error";
import { TEST_PASSWORD } from "../helpers/service-account";

// One request's calls share one context, as in the app, so a Refresh can mark its own request.
vi.unmock("@/lib/request-scope");
// The Refresh action asks Next to re-render the page in its own response; here that is only recorded.
const nextCache = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/cache", () => nextCache);

const fields = [{ name: "total", type: "NUMERIC" }];
/** A second after an aggregate queried at `queriedAt` leaves both its fresh and its stale window. */
const pastBothWindows = (queriedAt: string) =>
  new Date(
    Date.parse(queriedAt) + (CACHE_POLICY.aggregate.maxAgeSeconds + CACHE_POLICY.aggregate.staleSeconds + 1) * 1000,
  );
const aggregate = (storeId = "store-a", sql = "SELECT SUM(x) AS total FROM t WHERE sm_store_id = @store_id") => ({
  name: "cache_test",
  sql,
  cache: CACHE_POLICY.aggregate,
  params: [{ name: "store_id", type: "STRING" as const, value: storeId }],
});
const lines: LogEvent[] = [];
const originalNav = appConfig.nav;
/** A jobs.query answer held until `answered`, aborting as fetch does when its request's signal fires. */
const heldUntil = (answered: Promise<void>, signal?: AbortSignal) =>
  new Promise<Response>((resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    void answered.then(() => resolve(rowsResponse(fields, [{ total: "1" }])));
  });

function fakeStore(): CacheStore & { map: Map<string, { value: string; ttl: number }>; fail?: boolean } {
  const map = new Map<string, { value: string; ttl: number }>();
  const store = {
    name: "fake-kv",
    map,
    fail: false,
    async get(key: string) {
      if (store.fail) throw new Error("kv down");
      return map.get(key)?.value ?? null;
    },
    async put(key: string, value: string, ttl: number) {
      if (store.fail) throw new Error("kv down");
      map.set(key, { value, ttl });
    },
    async delete(key: string) {
      if (store.fail) throw new Error("kv down");
      map.delete(key);
    },
  };
  return store;
}

beforeEach(() => {
  nextCache.refresh.mockClear();
  setQueryCacheEnabled(true);
  resetQueryCache();
  setQueryCacheStore(null);
  lines.length = 0;
  setLogEmitter((line) => lines.push(JSON.parse(line) as LogEvent));
});
afterEach(() => {
  appConfig.nav = originalNav;
  setQueryCacheStore(undefined);
  resetQueryCache();
  vi.useRealTimers();
});

async function warehouse() {
  const access = await requireViewer({ live: true });
  return access.warehouse;
}

it("serves a repeat of a cached query from memory with zero new jobs, and keeps exact wire values", async () => {
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "12345678901234567890.12" }]) });
  const first = await (await warehouse()).query(aggregate());
  expect(first.servedFrom).toBe("warehouse");
  expect(first.rows[0]?.total).toBe("12345678901234567890.12");
  // A second request: new headers object, same deployment.
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  const access = await requireViewer({ live: true });
  const second = await access.warehouse.query(aggregate());
  expect(second.servedFrom).toBe("app-cache");
  expect(second.queriedAt).toBe(first.queriedAt);
  expect(second.rows).toEqual(first.rows);
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
  expect(lines.filter((line) => line.event === "bq_query").map((line) => line.app_cache)).toEqual(["miss"]);
  expect(lines.filter((line) => line.event === "app_cache").map((line) => line.app_cache)).toEqual(["hit"]);
  expect(access.request.provenance).toEqual({ oldestQueriedAt: first.queriedAt, servedFromCache: 1 });
});

const required = ["sm_store_id", "total"];
it.each([
  ["complete", required],
  ["missing field", ["sm_store_id"]],
  ["missing store key", ["total"]],
  ["wrong table", []],
] as const)(
  "checks every section against a %s navigation schema, with the original store guard",
  async (scenario, itemColumns) => {
    const icon = LayoutDashboard;
    appConfig.nav = [
      {
        href: "/summary",
        label: "Summary",
        icon,
        sections: {
          orders: { relation: "orders", fields: ["total"], mayBeEmpty: true },
          items: { relation: "items", fields: ["total"], mayBeEmpty: true },
        },
      },
      { href: "/other", label: "Other", icon, requirement: { relation: "other" } },
    ];
    const fields = ["table_name", "column_name"].map((name) => ({ name, type: "STRING" }));
    let reads = 0;
    await goLive({
      submit: (call) => {
        const { labels } = call.body as SubmittedQuery;
        if (labels.sm_query !== "module_columns") return rowsResponse([{ name: "present", type: "STRING" }], []);
        const items = ++reads === 1 ? itemColumns : required;
        return rowsResponse(fields, [
          ...required.map((column_name) => ({ table_name: "orders", column_name })),
          ...items.map((column_name) => ({ table_name: "items", column_name })),
        ]);
      },
    });
    vi.stubEnv("APP_STORE_ID", "store-a");
    const navigation = await loadModuleAvailability("store-a");
    expect(navigation.absent?.includes("/summary#items")).toBe(scenario !== "complete");
    expect(reads).toBe(1);
    nextViewerRequest();
    const ready = await loadModuleAvailability("store-a", "/summary");
    expect(ready.absent).toEqual([]);
    expect(ready.unknown).toEqual([]);
    expect(ready.missing).toEqual({});
    expect(reads).toBe(scenario === "complete" ? 1 : 2);
    expect(lines.filter((line) => line.cache_tier === "navigation")).toHaveLength(scenario === "complete" ? 1 : 0);
    await expect(loadModuleAvailability("store-b", "/summary")).rejects.toThrow(/not available/);
  },
);

function columnReads() {
  let now = Date.UTC(2026, 1, 1);
  const scope = {
    source: "managed" as const,
    environment: "preview",
    applicationId: "a",
    projectId: "project",
    transformedDatasetId: "d",
    metadataDatasetId: "m",
  };
  const result = {
    fields: [],
    rows: [{ table_name: "orders", column_name: "sm_store_id" }],
    truncated: false,
    job: null,
    bytesBilled: null,
    cacheHit: null,
  };
  const run = vi.fn(async () => result);
  const read = (tables: string, { app = "a", dataset = "d", refresh = false, navigation = false } = {}) =>
    cachedQuery(
      { ...scope, applicationId: app },
      { ...newRequestContext(), bypassCache: refresh },
      {
        name: "module_columns",
        sql: `SELECT * FROM ${dataset}.INFORMATION_SCHEMA.COLUMNS WHERE table_name IN UNNEST(JSON_VALUE_ARRAY(@relations))`,
        cache: CACHE_POLICY.schema,
        params: [{ name: "relations", type: "STRING", value: JSON.stringify(tables.split(",")) }],
      },
      {
        navigationInventory: {
          members: [dataset],
          check: navigation
            ? undefined
            : (rows) => rows.some((r) => r.table_name === "orders" && r.column_name === "sm_store_id"),
        },
      },
      run,
      () => now,
    );
  return {
    read,
    run,
    result,
    advance(ms: number) {
      now += ms;
    },
  };
}

it("shares one cold column read across concurrent requests", async () => {
  const { read, run, result } = columnReads();
  const pending = Promise.withResolvers<typeof result>();
  run.mockReturnValue(pending.promise);
  const both = Promise.all([read("orders"), read("orders")]);
  await vi.waitFor(() => expect(run).toHaveBeenCalled());
  pending.resolve(result);
  await both;
  expect(run).toHaveBeenCalledTimes(1);
});

it("only borrows a fresh, complete navigation schema in the current warehouse", async () => {
  const { read, run, result, advance } = columnReads();
  const first = await read("orders,items", { navigation: true });
  advance(500);
  expect(await read("orders")).toMatchObject({ servedFrom: "app-cache", queriedAt: first.queriedAt });
  expect((await read("orders", { app: "b" })).servedFrom).toBe("warehouse");
  expect((await read("orders", { dataset: "other" })).servedFrom).toBe("warehouse");
  const refreshed = await read("orders", { refresh: true });
  expect(refreshed.servedFrom).toBe("warehouse");
  expect((await read("orders")).queriedAt).toBe(refreshed.queriedAt);
  advance(CACHE_POLICY.schema.maxAgeSeconds * 1000);
  expect((await read("orders,returns")).servedFrom).toBe("warehouse");
  run.mockResolvedValueOnce({ ...result, truncated: true });
  await read("orders,items", { refresh: true, navigation: true });
  expect((await read("orders,products")).servedFrom).toBe("warehouse");
});

it("does not reuse an older column list after a different navigation query returns too much to store", async () => {
  const { read, run, result, advance } = columnReads();
  await read("orders,items", { navigation: true });
  advance(1);
  run.mockResolvedValueOnce({
    ...result,
    rows: Array.from({ length: 1000 }, (_, i) => ({ table_name: "other", column_name: "x".repeat(250) + i })),
  });
  await read("orders,other", { navigation: true });
  expect((await read("orders")).servedFrom).toBe("warehouse");
});

it("an older shared result cannot replace a newer inventory under a different query key", async () => {
  setQueryCacheStore(fakeStore());
  const { read, run, result, advance } = columnReads();
  await read("orders,items", { navigation: true });
  resetQueryCache();
  advance(1);
  run.mockResolvedValueOnce({ ...result, rows: [] });
  await read("orders,returns", { navigation: true });
  expect((await read("orders,items", { navigation: true })).servedFrom).toBe("app-cache");
  expect((await read("orders")).servedFrom).toBe("warehouse");
});

it.each(["hit", "miss"])("a delayed shared-cache %s cannot undo a newer refresh", async (scenario) => {
  const store = fakeStore();
  setQueryCacheStore(store);
  const { read, run, result, advance } = columnReads();
  await read("orders,items", { navigation: true });
  if (scenario === "hit") resetQueryCache();
  const started = Promise.withResolvers<string>();
  const delayed = Promise.withResolvers<string | null>();
  vi.spyOn(store, "get").mockImplementationOnce((key) => {
    started.resolve(key);
    return delayed.promise;
  });
  // A late hit would re-tag the old navigation entry. A late miss would
  // borrow it instead of honoring the report's own refreshed columns.
  const navigation = scenario === "hit";
  const tables = navigation ? "orders,items" : "orders";
  const slow = read(tables, { navigation });
  const previous = store.map.get(await started.promise)?.value ?? null;
  expect(previous !== null).toBe(navigation);
  advance(1);
  run.mockResolvedValueOnce({ ...result, rows: [] });
  const refreshed = await read(tables, { navigation, refresh: true });
  delayed.resolve(previous);
  expect(await slow).toMatchObject({ rows: [], queriedAt: refreshed.queriedAt });
  if (navigation) expect((await read("orders")).servedFrom).toBe("warehouse");
  expect(run).toHaveBeenCalledTimes(navigation ? 3 : 2);
});

it("dates a page's numbers by cached data only, and keeps a cached store list for missing-data notices", async () => {
  await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  const roster = { ...aggregate(), cache: CACHE_POLICY.roster };
  const first = await (await warehouse()).query(roster);
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  const access = await requireViewer({ live: true });
  expect((await access.warehouse.query(roster)).servedFrom).toBe("app-cache");
  expect(access.request.provenance).toEqual({
    oldestQueriedAt: null,
    oldestConfigurationQueriedAt: first.queriedAt,
    servedFromCache: 1,
  });
});

it("runs a query without a cache policy every time, and never stores an error", async () => {
  let failNext = false;
  const fake = await goLive({
    submit: () => {
      if (failNext) {
        failNext = false;
        return googleError(500, "backendError");
      }
      return rowsResponse(fields, [{ total: "1" }]);
    },
  });
  const { cache: _omitted, ...plain } = aggregate();
  const w = await warehouse();
  await w.query(plain);
  await w.query(plain);
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(2);
  // A cached query whose first run failed is retried on the next request, not served as empty.
  failNext = true;
  await expect(w.query(aggregate())).rejects.toBeInstanceOf(WarehouseError);
  const result = await w.query(aggregate());
  expect(result.servedFrom).toBe("warehouse");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(4);
});

it("coalesces separate concurrent requests into one job and traces every consumer", async () => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fake = await goLive({
    submit: async () => {
      await ready;
      return rowsResponse(fields, [{ total: "7" }]);
    },
  });
  const viewers = [];
  for (let i = 0; i < 3; i++) {
    requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
    viewers.push(await requireViewer({ live: true }));
  }
  const promises = viewers.map((viewer) => viewer.warehouse.query(aggregate()));
  await vi.waitFor(() => expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1));
  release();
  const results = await Promise.all(promises);
  expect(results.map((result) => result.rows[0]?.total)).toEqual(["7", "7", "7"]);
  expect(results.map((result) => result.servedFrom).sort()).toEqual(["app-cache", "app-cache", "warehouse"]);
  const consumers = viewers.filter((_viewer, index) => results[index]?.servedFrom === "app-cache");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
  expect(
    lines
      .filter((line) => line.event === "app_cache")
      .map((line) => line.app_request_id)
      .sort(),
  ).toEqual(consumers.map((viewer) => viewer.request.id).sort());
  expect(lines.filter((line) => line.event === "app_cache").every((line) => line.cache_tier === "inflight")).toBe(true);
  // The shared job finished during each consumer's request, so no page says it shows an older cached result.
  expect(viewers.map((viewer) => viewer.request.provenance)).toEqual(
    Array.from({ length: 3 }, () => ({ oldestQueriedAt: null, servedFromCache: 0 })),
  );
});

it("rereads a store's remembered currency for a Refresh", async () => {
  const basic = () => new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  let currency = "USD";
  const fake = await goLive({
    submit: () => rowsResponse(ROSTER_FIELDS, [storeRow("refresh-facts", "UTC", currency)]),
  });
  expect(await resolveReportStore("refresh-facts")).toMatchObject({ currency: "USD" });
  currency = "CAD";
  requestHeaders.current = basic();
  expect(await resolveReportStore("refresh-facts")).toMatchObject({ currency: "USD" });
  requestHeaders.current = basic();
  await requestRefresh();
  expect(await resolveReportStore("refresh-facts")).toMatchObject({ currency: "CAD" });
  // The next ordinary request keeps what the Refresh read.
  requestHeaders.current = basic();
  expect(await resolveReportStore("refresh-facts")).toMatchObject({ currency: "CAD" });
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(2);
});

it("keys on the store, the SQL and the parameters, so another store never reads this one's result", async () => {
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  const w = await warehouse();
  await w.query(aggregate("store-a"));
  await w.query(aggregate("store-b"));
  await w.query(aggregate("store-a", "SELECT SUM(y) AS total FROM t WHERE sm_store_id = @store_id"));
  await w.query({ ...aggregate("store-a"), maxRows: 5 });
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(4);
  const scope = {
    source: "bigquery" as const,
    environment: "local",
    applicationId: "app",
    projectId: "p",
    transformedDatasetId: "t",
    metadataDatasetId: "m",
  };
  const request = aggregate("store-a");
  // A caller-supplied revision must never opt an ordinary query into the optional-table policy.
  expect(await cacheKey(scope, { ...request, cache: CACHE_POLICY.liveStatus })).not.toBe(
    await cacheKey(scope, { ...request, cacheRevision: "missing-relation-is-empty" }),
  );
  expect(await cacheKey(scope, aggregate("store-a"))).not.toBe(
    await cacheKey({ ...scope, applicationId: "other" }, aggregate("store-a")),
  );
  expect(await cacheKey(scope, aggregate("store-a"))).not.toBe(
    await cacheKey({ ...scope, environment: "production" }, aggregate("store-a")),
  );
});

it("separates an inherited formula from a same-revision publication and its restore", async () => {
  const scope = {
    source: "managed" as const,
    environment: "local",
    applicationId: "app",
    projectId: "p",
    transformedDatasetId: "t",
    metadataDatasetId: "m",
  };
  const key = (revisions: Record<string, number>) =>
    cacheKey(scope, {
      name: "workspace_metric",
      workspace_metric: {
        metric: "order_count_summary",
        revision: 1,
        revisions,
        store: "store-a",
        start: "2026-12-01",
        end: "2026-12-02",
        grain: "day",
      },
    });
  const inherited = await key({ order_count: 1 });
  const published = await key({ order_count_summary: 1 });
  // An installed dashboard could still have this selection cached under
  // the old summary-only pin, even though the base supplied its formula.
  expect(published).not.toBe("7287010d3883fe96503717c831478761b6a3ea56161aa330d9645913ba6f6750");
  expect(inherited).not.toBe(published);
  expect(await key({ order_count: 1 })).toBe(inherited);
});

const nextViewerRequest = () =>
  (requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` }));

it("serves a fresh entry as is, a stale one while one background run replaces it, and nothing past both windows", async () => {
  const work: Promise<unknown>[] = [];
  setQueryCacheStore(null, (promise) => work.push(promise));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
  let total = 1;
  let releaseReplacement!: () => void;
  const replacementReady = new Promise<void>((resolve) => {
    releaseReplacement = resolve;
  });
  const fake = await goLive({
    submit: async () => {
      if (total === 2) await replacementReady;
      return rowsResponse(fields, [{ total: String(total) }]);
    },
  });
  const first = await (await warehouse()).query(aggregate());
  const submits = () => fake.calls.filter((call) => call.kind === "submit").length;
  // Fresh: as is, no job.
  vi.setSystemTime(new Date("2026-10-24T12:04:59Z"));
  nextViewerRequest();
  const hit = await (await warehouse()).query(aggregate());
  expect(hit.servedFrom).toBe("app-cache");
  expect(hit.stale).toBeUndefined();
  expect(submits()).toBe(1);
  // Stale: served at once with its own queriedAt, and one background run replaces it,
  // however many requests read it meanwhile.
  vi.setSystemTime(new Date("2026-10-24T12:05:01Z"));
  total = 2;
  nextViewerRequest();
  const access = await requireViewer({ live: true });
  const [stale, again] = await Promise.all([access.warehouse.query(aggregate()), access.warehouse.query(aggregate())]);
  releaseReplacement();
  expect(stale).toMatchObject({
    servedFrom: "app-cache",
    stale: true,
    queriedAt: first.queriedAt,
    rows: [{ total: "1" }],
  });
  // Both reads return while the replacement is held, regardless of key-digest completion order.
  expect(again.servedFrom).toBe("app-cache");
  expect(again.stale).toBe(true);
  expect(access.request.provenance.oldestQueriedAt).toBe(first.queriedAt);
  await Promise.all(work);
  expect(submits()).toBe(2);
  expect(lines.filter((line) => line.event === "app_cache").map((line) => line.app_cache)[1]).toBe("stale");
  expect(lines.filter((line) => line.event === "bq_query").map((line) => line.app_cache)).toEqual([
    "miss",
    "revalidate",
  ]);
  // The replacement is what the next request reads.
  nextViewerRequest();
  expect((await (await warehouse()).query(aggregate())).rows).toEqual([{ total: "2" }]);
  expect(submits()).toBe(2);
  // Past the stale window the request waits for the warehouse.
  vi.setSystemTime(pastBothWindows("2026-10-24T12:05:01Z"));
  total = 3;
  nextViewerRequest();
  const late = await (await warehouse()).query(aggregate());
  expect(late).toMatchObject({ servedFrom: "warehouse", rows: [{ total: "3" }] });
  expect(submits()).toBe(3);
});

it("keeps a stale entry when its background run fails, and lets a later request try again", async () => {
  const work: Promise<unknown>[] = [];
  setQueryCacheStore(null, (promise) => work.push(promise));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
  let fail = false;
  const fake = await goLive({
    submit: () => (fail ? googleError(500, "backendError") : rowsResponse(fields, [{ total: "1" }])),
  });
  await (await warehouse()).query(aggregate());
  vi.setSystemTime(new Date("2026-10-24T12:06:00Z"));
  fail = true;
  nextViewerRequest();
  expect((await (await warehouse()).query(aggregate())).rows).toEqual([{ total: "1" }]);
  await Promise.all(work);
  expect(lines.filter((line) => line.event === "bq_query").at(-1)).toMatchObject({
    app_cache: "revalidate",
    level: "warn",
  });
  // Keep the last good data, tell the viewer about the failure, and retry once.
  fail = false;
  nextViewerRequest();
  const retry = await requireViewer({ live: true });
  expect((await retry.warehouse.query(aggregate())).rows).toEqual([{ total: "1" }]);
  expect(retry.request.provenance.refreshFailed).toBe(true);
  await Promise.all(work);
  nextViewerRequest();
  const recovered = await requireViewer({ live: true });
  expect((await recovered.warehouse.query(aggregate())).stale).toBeUndefined();
  expect(recovered.request.provenance.refreshFailed).toBeUndefined();
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(3);
});

it("expires entries past their policy and bypasses the cache for a Refresh", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  await (await warehouse()).query(aggregate());
  vi.setSystemTime(new Date("2026-10-24T12:04:59Z"));
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  expect((await (await warehouse()).query(aggregate())).servedFrom).toBe("app-cache");
  vi.setSystemTime(pastBothWindows("2026-10-24T12:00:00Z"));
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  expect((await (await warehouse()).query(aggregate())).servedFrom).toBe("warehouse");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(2);
  // Refresh re-renders within its own request: that request runs the query again and replaces the entry.
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  await requestRefresh();
  expect(nextCache.refresh).toHaveBeenCalledOnce();
  const refreshed = await requireViewer({ live: true });
  expect(refreshed.request.bypassCache).toBe(true);
  // Its identical reads (the sidebar's, the report's own checks, the status strip's) share one run.
  const [read, again] = await Promise.all([
    refreshed.warehouse.query(aggregate()),
    refreshed.warehouse.query(aggregate()),
  ]);
  // Either read may start the run (its key digest settles off the main thread); the other joins it.
  expect([read.servedFrom, again.servedFrom].sort()).toEqual(["app-cache", "warehouse"]);
  expect(again.rows).toEqual(read.rows);
  expect(lines.filter((line) => line.event === "bq_query").at(-1)?.app_cache).toBe("bypass");
  // The next request is an ordinary one, served from the replaced entry.
  requestHeaders.current = new Headers({ authorization: `Basic ${btoa(`viewer:${TEST_PASSWORD}`)}` });
  const next = await requireViewer({ live: true });
  expect(next.request.bypassCache).toBe(false);
  expect((await next.warehouse.query(aggregate())).servedFrom).toBe("app-cache");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(3);
});

it("serves an empty result stale like any other, as of its own query, while a background run reads the delivery", async () => {
  const work: Promise<unknown>[] = [];
  const store = fakeStore();
  setQueryCacheStore(store, (promise) => work.push(promise));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
  let rows: Record<string, string>[] = [];
  const fake = await goLive({ submit: () => rowsResponse(fields, rows) });
  await (await warehouse()).query(aggregate());
  await Promise.all(work);
  expect([...store.map.values()][0]?.ttl).toBe(
    CACHE_POLICY.aggregate.maxAgeSeconds + CACHE_POLICY.aggregate.staleSeconds,
  );
  // Past its fresh age the empty answer is served at once, labeled with when it was queried.
  vi.setSystemTime(new Date("2026-10-24T13:00:00Z"));
  rows = [{ total: "1" }];
  nextViewerRequest();
  expect(await (await warehouse()).query(aggregate())).toMatchObject({
    servedFrom: "app-cache",
    queriedAt: "2026-10-24T12:00:00.000Z",
    rows: [],
  });
  await Promise.all(work);
  nextViewerRequest();
  expect((await (await warehouse()).query(aggregate())).rows).toEqual([{ total: "1" }]);
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(2);
});

it("honors the caller's deadline while the shared cache is still reading", async () => {
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  const store = fakeStore();
  const read = vi.fn(() => new Promise<string | null>(() => {}));
  setQueryCacheStore({ ...store, get: read });
  const deadline = new AbortController();
  const waiting = (await warehouse()).query(aggregate(), { signal: deadline.signal });
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  deadline.abort(new DOMException("Deadline exceeded", "TimeoutError"));
  await expect(waiting).rejects.toMatchObject({ kind: "deadline_exceeded" });
  expect(lines.find((line) => line.error_reason === "wait_ended")?.cache_tier).toBe(store.name);
  expect(fake.submitted()).toHaveLength(0);
});

it("lets a caller stop waiting while the run it started finishes and serves the next request", async () => {
  const work: Promise<unknown>[] = [];
  setQueryCacheStore(null, (promise) => work.push(promise));
  let release = () => {};
  const answered = new Promise<void>((resolve) => (release = resolve));
  const fake = await goLive({
    submit: (_, signal) => heldUntil(answered, signal),
  });
  const deadline = new AbortController();
  const waiting = (await warehouse()).query(aggregate(), { signal: deadline.signal });
  await vi.waitFor(() => expect(fake.calls.some((call) => call.kind === "submit")).toBe(true));
  deadline.abort(new DOMException("Deadline exceeded", "TimeoutError"));
  await expect(waiting).rejects.toMatchObject({ kind: "deadline_exceeded" });
  expect(lines.find((line) => line.error_reason === "wait_ended")).toMatchObject({
    event: "app_cache",
    level: "warn",
    error_kind: "deadline_exceeded",
  });
  release();
  await Promise.all(work);
  nextViewerRequest();
  expect((await (await warehouse()).query(aggregate())).servedFrom).toBe("app-cache");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
});

it("bounds a shared run by its starting caller's deadline, as an uncached query is", async () => {
  await goLive({ submit: (_, signal) => heldUntil(new Promise(() => {}), signal) });
  // A deadline during the one submission cannot tell whether the job started.
  await expect((await warehouse()).query(aggregate(), { deadlineMs: 50 })).rejects.toMatchObject({
    kind: "submission_indeterminate",
  });
  expect(lines.find((line) => line.event === "bq_query")).toMatchObject({
    level: "warn",
    error_kind: "submission_indeterminate",
  });
});

it("reads a stale shared entry once: its background run does not read it again", async () => {
  const work: Promise<unknown>[] = [];
  const store = fakeStore();
  setQueryCacheStore(store, (promise) => work.push(promise));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  await (await warehouse()).query(aggregate());
  await Promise.all(work);
  // Another isolate: memory is empty and the shared entry is stale.
  resetQueryCache();
  vi.setSystemTime(new Date("2026-10-24T12:06:00Z"));
  const reads = vi.spyOn(store, "get");
  nextViewerRequest();
  // Served at once from the stale shared entry, as of its own query.
  expect(await (await warehouse()).query(aggregate())).toMatchObject({
    servedFrom: "app-cache",
    queriedAt: "2026-10-24T12:00:00.000Z",
  });
  await Promise.all(work);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(2);
});

it("never ends a joining caller's wait with the budget of the caller that started the run", async () => {
  let release = () => {};
  const answered = new Promise<void>((resolve) => (release = resolve));
  const fake = await goLive({
    submit: (_, signal) => heldUntil(answered, signal),
  });
  const starter = new AbortController();
  const first = (await warehouse()).query(aggregate(), { signal: starter.signal });
  await vi.waitFor(() => expect(fake.calls.some((call) => call.kind === "submit")).toBe(true));
  nextViewerRequest();
  const joiner = (await warehouse()).query(aggregate());
  nextViewerRequest();
  // A joiner with its own short budget stops at it, and only it does.
  await expect(
    (await warehouse()).query(aggregate(), { signal: AbortSignal.abort(new DOMException("", "TimeoutError")) }),
  ).rejects.toMatchObject({ kind: "deadline_exceeded" });
  starter.abort();
  await expect(first).rejects.toMatchObject({ kind: "cancelled" });
  release();
  await expect(joiner).resolves.toMatchObject({ rows: [{ total: "1" }] });
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
});

it("replaces a stale memory entry with another isolate's newer shared one instead of running a job", async () => {
  const work: Promise<unknown>[] = [];
  const store = fakeStore();
  setQueryCacheStore(store, (promise) => work.push(promise));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  await (await warehouse()).query(aggregate());
  await Promise.all(work);
  // Another isolate replaced the shared entry at 12:06; this isolate's memory still holds the 12:00 one.
  const [key, held] = [...store.map][0] ?? assert.fail("no shared entry");
  const replacedAt = Date.parse("2026-10-24T12:06:00Z");
  const { maxAgeSeconds, staleSeconds } = CACHE_POLICY.aggregate;
  store.map.set(key, {
    ...held,
    value: JSON.stringify({
      ...JSON.parse(held.value),
      rows: [{ total: "2" }],
      queriedAt: new Date(replacedAt).toISOString(),
      freshUntil: replacedAt + maxAgeSeconds * 1000,
      staleUntil: replacedAt + (maxAgeSeconds + staleSeconds) * 1000,
    }),
  });
  vi.setSystemTime(new Date("2026-10-24T12:07:00Z"));
  nextViewerRequest();
  // The stale memory entry answers at once; its background run finds the newer shared entry.
  expect((await (await warehouse()).query(aggregate())).rows).toEqual([{ total: "1" }]);
  await Promise.all(work);
  expect(lines.filter((line) => line.event === "app_cache").at(-1)).toMatchObject({
    app_cache: "revalidate",
    cache_tier: "fake-kv",
  });
  nextViewerRequest();
  expect(await (await warehouse()).query(aggregate())).toMatchObject({
    servedFrom: "app-cache",
    rows: [{ total: "2" }],
  });
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
});

it("keys a read by the parameters its SQL reads, so every store shares a store-free read", async () => {
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  const w = await warehouse();
  // The store parameter only satisfies a fixed-store deployment's check; the SQL never reads it.
  for (const store of ["store-a", "store-b"]) await w.query(aggregate(store, "SELECT COUNT(*) AS total FROM catalog"));
  for (const store of ["store-a", "store-b"]) await w.query(aggregate(store));
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(3);
  // A parameter named in another case still counts as read: when in doubt, the key keeps it.
  for (const store of ["store-a", "store-b"])
    await w.query(aggregate(store, "SELECT SUM(x) AS total FROM t WHERE sm_store_id = @Store_Id"));
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(5);
});

it("drops a stale entry whose replacement is too large to store, so the next request reads the warehouse", async () => {
  const work: Promise<unknown>[] = [];
  const store = fakeStore();
  setQueryCacheStore(store, (promise) => work.push(promise));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-24T12:00:00Z"));
  let big = false;
  const fake = await goLive({
    submit: () =>
      rowsResponse(
        fields,
        big ? Array.from({ length: 20_000 }, (_, i) => ({ total: `${i}.000000000` })) : [{ total: "1" }],
      ),
  });
  const query = { ...aggregate(), maxRows: 20_000, partial: true };
  await (await warehouse()).query(query);
  await Promise.all(work);
  expect(store.map.size).toBe(1);
  // Stale: served at once while its replacement runs, and that replacement does not fit.
  vi.setSystemTime(new Date("2026-10-24T12:06:00Z"));
  big = true;
  nextViewerRequest();
  expect((await (await warehouse()).query(query)).rows).toEqual([{ total: "1" }]);
  await Promise.all(work);
  expect(lines.filter((line) => line.event === "app_cache").at(-1)?.app_cache).toBe("skip");
  expect(store.map.size).toBe(0);
  // Neither tier serves the out-of-date entry again.
  nextViewerRequest();
  const next = await (await warehouse()).query(query);
  expect(next.servedFrom).toBe("warehouse");
  expect(next.rows.length).toBeGreaterThan(1);
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(3);
});

it("uses the shared store when one exists, survives its failure, and skips oversized results", async () => {
  const store = fakeStore();
  setQueryCacheStore(store);
  expect(queryCacheTiers()).toEqual(["memory", "fake-kv"]);
  const fake = await goLive({
    submit: (call) =>
      (call.body as { query: string }).query.includes("big")
        ? rowsResponse(
            fields,
            Array.from({ length: 20_000 }, (_, i) => ({ total: `${i}.000000000` })),
          )
        : rowsResponse(fields, [{ total: "1" }]),
  });
  const w = await warehouse();
  await w.query(aggregate());
  expect(store.map.size).toBe(1);
  expect([...store.map.values()][0]?.ttl).toBe(
    CACHE_POLICY.aggregate.maxAgeSeconds + CACHE_POLICY.aggregate.staleSeconds,
  );
  // Another isolate: memory is empty, the shared store answers.
  resetQueryCache();
  expect((await w.query(aggregate())).servedFrom).toBe("app-cache");
  expect(lines.filter((line) => line.event === "app_cache").at(-1)?.cache_tier).toBe("fake-kv");
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
  // The store fails: the warehouse still answers, and the failure is a warning line, not an error page.
  resetQueryCache();
  store.fail = true;
  expect((await w.query(aggregate())).servedFrom).toBe("warehouse");
  expect(lines.filter((line) => line.event === "app_cache" && line.app_cache === "error")).toHaveLength(2);
  store.fail = false;
  // An oversized result is served but not stored anywhere.
  const big = await w.query({
    ...aggregate("store-a", "SELECT big FROM t WHERE sm_store_id = @store_id"),
    maxRows: 20_000,
    partial: true,
  });
  expect(JSON.stringify(big.rows).length).toBeGreaterThan(CACHE_MAX_ENTRY_BYTES);
  expect(lines.filter((line) => line.event === "app_cache").at(-1)?.app_cache).toBe("skip");
  expect(store.map.size).toBe(1);
});

it("on Workers, keeps a shared run and its write alive past the response and still logs a failed write", async () => {
  const work: Promise<unknown>[] = [];
  const store = fakeStore();
  setQueryCacheStore(store, (promise) => work.push(promise));
  await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  store.fail = true;
  expect((await (await warehouse()).query(aggregate())).servedFrom).toBe("warehouse");
  // The run other requests may join, and the shared-tier write, which the response does not wait for.
  expect(work).toHaveLength(2);
  await Promise.all(work);
  expect(lines.filter((line) => line.event === "app_cache" && line.error_reason === "write_failed")).toHaveLength(1);
});

it("checks the store parameter of a fixed-store deployment before any cache read", async () => {
  const fake = await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  vi.stubEnv("APP_STORE_ID", "store-a");
  const w = await warehouse();
  await w.query(aggregate("store-a"));
  await expect(w.query(aggregate("store-b"))).rejects.toThrow(/not available/);
  expect(fake.calls.filter((call) => call.kind === "submit")).toHaveLength(1);
});

it("reuses warm Live panels only within the current build, and skips panels for stores without Live", async () => {
  let builtAt: string | null = "1765900000000000";
  let panelJobs = 0;
  const fields = [
    { name: "sm_store_id", type: "STRING" },
    { name: "built_at", type: "TIMESTAMP" },
  ];
  await goLive({
    submit: withStores(
      (call) => {
        const { query } = call.body as { query: string };
        if (query.includes("AS built_at")) {
          expect(query).toContain("MAX(table_built_at)");
          return rowsResponse(fields, builtAt === null ? [] : [{ sm_store_id: "store-a", built_at: builtAt }]);
        }
        panelJobs++;
        return rowsResponse([], []);
      },
      ["store-a"],
    ),
  });
  const { queryLiveToday, queryLiveHours } = await import("@/features/live/bigquery");
  async function panels() {
    const { excluded } = await queryLiveToday("store-a", []);
    await queryLiveHours("store-a", []);
    return excluded;
  }
  expect(await panels()).toHaveLength(0);
  await panels();
  expect(panelJobs).toBe(2);
  // Each hourly build moves the revision, so no cached read outlives the build it came from.
  builtAt = "1765903600000000";
  await panels();
  expect(panelJobs).toBe(4);
  // A store absent from the table has no Live: panel loaders short-circuit with zero BigQuery jobs.
  builtAt = null;
  expect(await panels()).toHaveLength(1);
  expect(panelJobs).toBe(4);
});

it("treats CACHE_POLICY.liveStatus as configuration with no stale window so sidebar checks never alter Core provenance", async () => {
  expect(CACHE_POLICY.liveStatus).toEqual({
    maxAgeSeconds: 60,
    staleSeconds: 0,
    configuration: true,
    missingRelationIsEmpty: true,
  });
  await goLive({ submit: () => rowsResponse(fields, [{ total: "1" }]) });
  const liveStatusQuery = { ...aggregate(), name: "live_availability", cache: CACHE_POLICY.liveStatus };
  const first = await (await warehouse()).query(liveStatusQuery);
  nextViewerRequest();
  const access = await requireViewer({ live: true });
  expect((await access.warehouse.query(liveStatusQuery)).servedFrom).toBe("app-cache");
  expect(access.request.provenance).toEqual({
    oldestQueriedAt: null,
    oldestConfigurationQueriedAt: first.queriedAt,
    servedFromCache: 1,
  });
});
