import { assert, expect, it, vi } from "vitest";
import { appConfig } from "@/app.config";
import { WarehouseError } from "./warehouse-error";
import { loadModuleAvailability } from "./module-readiness.server";
const { query, guard, metadata, stores } = vi.hoisted(() => ({
  query: vi.fn(),
  guard: vi.fn(),
  metadata: vi.fn(),
  stores: vi.fn(),
}));
vi.mock("./stores.server", () => ({ loadStores: stores }));
vi.mock("@/lib/auth/require-viewer", () => ({ requireViewer: guard }));
vi.mock("./report-metadata.server", () => ({ loadReportMetadata: metadata }));

it("uses confirmed store coverage and checks section fields separately", async () => {
  const source = "rpt_subscriptions_performance_daily";
  const fields = appConfig.nav.find((item) => item.href === "/subscriptions")?.sections?.subscriptions?.fields ?? [];
  guard.mockResolvedValue({ mode: "live", warehouse: { table: () => "`project.dataset.obt_orders`", query } });
  query.mockResolvedValue({
    rows: ["sm_store_id", ...fields].map((column_name) => ({ table_name: source, column_name })),
  });
  metadata.mockImplementation(async (store: string) => ({
    sources: [{ relation: source, hasData: store === "connected" }],
  }));
  const ready = await loadModuleAvailability("connected");
  expect(ready.missing["/subscriptions"]).toBeUndefined();
  expect(ready.missing["/subscriptions#subscription-list"]).toContain("obt_subscriptions");
  expect((await loadModuleAvailability("other")).missing["/subscriptions"]).toContain("Daily subscription records");
  query.mockRejectedValue(new WarehouseError("permission_denied"));
  metadata.mockResolvedValue({ sources: [] });
  const unavailableCheck = await loadModuleAvailability("other");
  expect(unavailableCheck.unknown).toContain("/subscriptions");
  expect(unavailableCheck.missing["/subscriptions"]).toBeUndefined();
});

it("distinguishes store coverage from open orders before the dictionary observes a store", async () => {
  const report = appConfig.nav.find((item) => item.href === "/fulfillment")?.sections?.fulfillment;
  assert.isDefined(report);
  guard.mockResolvedValue({
    mode: "live",
    warehouse: { table: (name: string) => `\`project.dataset.${name}\``, query },
  });
  metadata.mockResolvedValue({
    sources: [{ relation: report.relation, metadata: "accessible", scope: "unknown", hasData: null }],
  });
  const columns = ["sm_store_id", ...(report.fields ?? [])].map((column_name) => ({
    table_name: report.relation,
    column_name,
  }));
  query.mockImplementation(async (request) => {
    if (request.name === "module_columns") return { rows: columns };
    expect(request.sql).toContain("WHERE sm_store_id = @store_id");
    expect(request.sql).not.toContain("WHERE order_fulfillment_status");
    return { rows: [{ relation: report.relation, has_rows: request.params[0].value === "fulfilled-store" }] };
  });
  expect((await loadModuleAvailability("fulfilled-store")).missing["/fulfillment"]).toBeUndefined();
  expect((await loadModuleAvailability("no-feed")).missing["/fulfillment#fulfillment"]).toBe(report.emptyReason);
  expect((await loadModuleAvailability("no-feed")).missing["/fulfillment"]).toBeTruthy();
  query.mockImplementation(async (request) => {
    if (request.name === "module_columns") return { rows: columns };
    throw new WarehouseError("permission_denied");
  });
  const unknown = await loadModuleAvailability("unverified");
  expect(unknown.unknown).toContain("/fulfillment");
  expect(unknown.missing["/fulfillment"]).toBeUndefined();
});

it("checks every data-backed report for the authorized store and keeps a covered portfolio and subscription list usable", async () => {
  const reports = appConfig.nav.filter((item) => item.group !== "Reference");
  const requirements = reports.flatMap((r) => [
    ...(r.requirement ? [r.requirement] : []),
    ...Object.values(r.sections ?? {}).flatMap((source) => [source, ...(source.alsoRequires ?? [])]),
  ]);
  const columns = requirements.flatMap((r) =>
    ["sm_store_id", ...(r.fields ?? [])].map((column_name) => ({ table_name: r.relation, column_name })),
  );
  guard.mockResolvedValue({
    mode: "live",
    storeId: null,
    warehouse: { table: (relation: string) => "`project.dataset." + relation + "`", query },
  });
  metadata.mockImplementation(async (storeId: string, relations: string[]) => ({
    sources: relations.map((relation) => ({
      relation,
      hasData: storeId === "full" || (storeId === "partial" && relation === "obt_subscriptions"),
    })),
  }));
  stores.mockResolvedValue([{ id: "full" }, { id: "empty" }]);
  query.mockImplementation(async (request) => {
    if (request.name === "module_columns") return { rows: columns };
    expect(request.name).toBe("module_portfolio_coverage");
    expect(JSON.parse(request.params[0].value)).toEqual(["full", "empty"]);
    return { rows: [{ has_rows: true }] };
  });
  expect((await loadModuleAvailability("full")).missing).toEqual({});
  const empty = await loadModuleAvailability("empty");
  for (const report of reports.filter((r) => r.scope !== "all-stores"))
    expect(empty.missing[report.href], report.label).toBeTruthy();
  expect(empty.missing["/stores"]).toBeUndefined();
  expect(empty.missingSources?.["/subscriptions#billing-queue"]).toBe("Subscription data");
  const partial = await loadModuleAvailability("partial");
  expect(partial.missing["/subscriptions"]).toBeUndefined();
  expect(partial.missing["/subscriptions#subscriptions"]).toBeTruthy();
  expect(partial.missing["/subscriptions#subscription-list"]).toBeUndefined();
  query.mockImplementation(async (request) => ({
    rows: request.name === "module_columns" ? columns : [{ has_rows: false }],
  }));
  expect((await loadModuleAvailability("empty-portfolio")).missing["/stores"]).toBeTruthy();
});

it("keeps inventory totals and location summaries available when the worklist lacks SKU", async () => {
  const relation = "obt_inventory_positions";
  const fields = [
    "sm_store_id",
    "source_system",
    "inventory_quantity_available",
    "inventory_location_type",
    "is_inventory_default_total_eligible",
    "is_inventory_quantity_eligible",
    "inventory_location_name",
    "inventory_snapshot_at",
  ];
  guard.mockResolvedValue({ mode: "live", storeId: "shop", warehouse: { table: (name: string) => name, query } });
  metadata.mockResolvedValue({ sources: [{ relation, hasData: true }] });
  query.mockResolvedValue({ rows: fields.map((column_name) => ({ table_name: relation, column_name })) });
  const { missing } = await loadModuleAvailability("shop");
  expect(missing["/inventory#inventory"]).toContain("sku");
  for (const href of ["/inventory", "/inventory#inventory-locations", "/inventory#inventory-totals"]) {
    expect(missing[href], href).toBeUndefined();
  }
});
