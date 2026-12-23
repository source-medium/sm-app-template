import { hasReportPage } from "../../scripts/lib/report-page";
import { expect, it } from "vitest";
import { exportPath, numbersFrom, REPORTS, skipped } from "../../scripts/lib/numbers";

const report = REPORTS.find((item) => item.name === "overview");
if (!report) throw new Error("Expected the Overview report");
const window = { from: "2026-11-01", to: "2026-11-02" };
const header =
  "data_mode,store_id,from,to,row_type,period_from,period_to,net_revenue,summary_orders,ad_spend,website_sessions";
const line = (type: string, from: string, to: string, values: string, mode = "live") =>
  `${mode},democo,${window.from},${window.to},${type},${from},${to},${values}`;
const total = line("total", window.from, window.to, "30.5,3,,100");
const day = line("period", "2026-11-01", "2026-11-01", "30.5,3,,100");

it("states each exported measure with the metric its report binds, its dates and channel", () => {
  const { numbers } = numbersFrom(report, [header, total, day].join("\n"), "democo", window, "online_dtc");
  expect(numbers[0]).toEqual({
    output: "overview.net_revenue",
    metric: "order_net_revenue_summary",
    ...window,
    where: { sm_channel: "online_dtc" },
    value: "30.5",
  });
  expect(numbers.find((item) => item.output === "overview.ad_spend")?.value).toBeNull();
});

it("reports a total or day the export leaves out as a blank", () => {
  const of = (csv: string) =>
    numbersFrom(report, csv, "democo", window, null)
      .numbers.filter((item) => item.output === "overview.net_revenue")
      .map((item) => [item.from, item.to, item.value]);
  expect(of([header, total, day].join("\n"))).toContainEqual(["2026-11-02", "2026-11-02", null]);
  expect(of(header)).toEqual([
    ["2026-11-01", "2026-11-02", null],
    ["2026-11-01", "2026-11-01", null],
    ["2026-11-02", "2026-11-02", null],
  ]);
});

it("refuses sample data, another store, other dates and a missing column", () => {
  const read =
    (csv: string, store = "democo") =>
    () =>
      numbersFrom(report, csv, store, window, null);
  const sample = line("total", window.from, window.to, "1,1,1,1", "sample");
  expect(read([header, sample].join("\n"))).toThrow(/not live data/);
  expect(read([header, total].join("\n"), "other")).toThrow(/not live data/);
  expect(read([header.replace("net_revenue", "revenue"), total].join("\n"))).toThrow(/no net_revenue column/);
});

it("asks for all channels explicitly and names what it leaves out", () => {
  expect(exportPath(report, "democo", window, null)).toBe(
    "/overview/export?grain=day&store=democo&from=2026-11-01&to=2026-11-02&sales_channel=",
  );
  const left = skipped(["/overview", "/orders"]);
  expect(left).toContainEqual({ output: "/orders", reason: "the page has no export of period totals to read" });
  expect(left.map((item) => item.output)).not.toContain("/overview");
  expect(left.map((item) => item.output)).toContain("/performance by platform");
});

const named = (name: string) => {
  const found = REPORTS.find((item) => item.name === name);
  if (!found) throw new Error(`Expected ${name}`);
  return found;
};
const scoped = ["live", "democo", window.from, window.to].join(",");

it.runIf(hasReportPage("/geography"))("lists each country beside the total, by the code the warehouse stores", () => {
  const csv = [
    "data_mode,store_id,from,to,row_type,location,net_revenue,valid_orders",
    `${scoped},total,,30,3`,
    `${scoped},group,US,20,2`,
    `${scoped},remainder,(other),10,1`,
  ].join("\n");
  const { numbers, lists } = numbersFrom(named("geography"), csv, "democo", window, "online_dtc");
  expect(numbers.map((item) => item.value)).toEqual(["30", "3"]);
  expect(lists).toHaveLength(2);
  // The rest is no country, so the check says the list leaves some out.
  expect(lists[0]).toMatchObject({
    output: "geography.net_revenue",
    metric: "order_net_revenue",
    by: ["order_shipping_country_code"],
    some: false,
    where: { sm_channel: "online_dtc" },
    rows: [{ of: ["US"], value: "20" }],
  });
});

it("refuses an export that lost a column, one that claims no metric too", () => {
  const business = named("performance.business");
  const columns = Object.keys(business.claims);
  const csv = (kept: string[]) =>
    [`data_mode,store_id,from,to,row_type,${kept.join(",")}`, `${scoped},total,${kept.map(() => "1").join(",")}`].join(
      "\n",
    );
  expect(numbersFrom(business, csv(columns), "democo", window, null).numbers.length).toBeGreaterThan(0);
  for (const lost of columns)
    expect(() =>
      numbersFrom(business, csv(columns.filter((column) => column !== lost)), "democo", window, null),
    ).toThrow(`no ${lost} column`);
});

it("lists campaigns by platform and ID, with every key a platform is stored under, and owes no total", () => {
  const campaigns = named("paid_marketing.campaigns");
  const columns = Object.keys(campaigns.claims);
  const csv = [
    `data_mode,store_id,from,to,campaign_id,ad_platform,${columns.join(",")}`,
    `${scoped},c1,meta_ads,${columns.map((_, index) => index).join(",")}`,
  ].join("\n");
  const { numbers, lists } = numbersFrom(campaigns, csv, "democo", window, null);
  expect(numbers).toEqual([]);
  expect(lists.map((list) => list.rows)).toEqual(
    columns.map((_, index) => [{ of: ["meta_ads", "c1"], value: String(index) }]),
  );
  expect(lists[0]?.joined.source_system).toContainEqual(["meta_ads", "facebook_ads"]);
  // A list with no rows is still reported, so a page that lost them all is seen.
  expect(numbersFrom(campaigns, "data_mode", "democo", window, null).lists).toHaveLength(columns.length);
  expect(exportPath(campaigns, "democo", window, null)).not.toContain("sales_channel");
});
