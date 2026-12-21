import { expect, it } from "vitest";
import {
  earliest,
  workspaceOverlay,
  overlayTotal,
  standardSectionNote,
  workspaceChannels,
  workspaceDefinitionsUsed,
  workspaceFilters,
  workspaceProblem,
  workspaceStandardNote,
  workspaceSummary,
  type MetricStatus,
} from "./workspace-metrics";

const revenue = { metric: "order_net_revenue_summary", label: "Net revenue", revision: 3 } as const;
const orders = { metric: "order_count_summary", label: "Orders", revision: 5 } as const;

it("names the definitions in use with their revisions, and only those", () => {
  const status: MetricStatus[] = [
    { ...revenue, state: "applied" },
    { ...orders, state: "applied" },
    { metric: "total_ad_spend_summary", label: "Ad spend", revision: 2, state: "standard", reason: "cross_table" },
  ];
  expect(workspaceSummary(status)).toBe("Workspace definitions in use: Net revenue v3 and Orders v5.");
  expect(workspaceSummary([{ ...revenue, state: "applied" }])).toBe("Workspace definition in use: Net revenue v3.");
  expect(workspaceSummary([{ ...revenue, state: "failed" }])).toBeNull();
  expect(workspaceSummary(undefined)).toBeNull();
});

it("says what each number shows when its workspace definition cannot answer, with a readable fallback reason", () => {
  expect(
    workspaceStandardNote([
      { ...revenue, state: "standard", reason: "beyond_confirmed_history" },
      { ...orders, state: "standard", reason: "something_new" },
    ]),
  ).toBe(
    "Net revenue uses the standard definition here because the dates reach past the store's last confirmed day (workspace v3) and Orders uses the standard definition here because its workspace definition cannot answer this view (workspace v5).",
  );
  // A ratio the page divides itself follows the numbers shown; a number the page has no standard value for is hidden.
  expect(
    workspaceStandardNote([
      {
        metric: "marketing_efficiency_ratio_summary",
        label: "MER",
        revision: 2,
        otherwise: "ratio",
        state: "standard",
        reason: "missing_inputs",
      },
      {
        metric: "website_sessions_summary_order_rate",
        label: "Conversion rate",
        revision: 5,
        otherwise: "hidden",
        state: "standard",
        reason: "beyond_confirmed_history",
      },
    ]),
  ).toBe(
    "MER uses the standard ratio here because a table, column or measure it reads is missing (workspace v2) and Conversion rate is not shown here because the dates reach past the store's last confirmed day (workspace v5).",
  );
  expect(workspaceStandardNote([{ ...revenue, state: "applied" }])).toBeNull();
});

it("reports a changed definition before a failed read, and prefixes a comparison's notice", () => {
  expect(workspaceProblem([{ ...revenue, state: "applied" }])).toBeNull();
  expect(workspaceProblem([{ ...orders, state: "failed" }])).toEqual({
    title: "Custom workspace metric unavailable",
    remedy: "Could not load the workspace definition for Orders. Reload the page to try again.",
  });
  expect(
    workspaceProblem(
      [
        { ...orders, state: "failed" },
        { ...revenue, state: "changed" },
      ],
      "Previous period",
    ),
  ).toEqual({
    title: "Previous period: workspace definition changed",
    remedy:
      "A new revision of the workspace definition for Net revenue was published while this page loaded. Reload the page.",
  });
});

it("sends a channel filter the contract can express and keeps standard definitions for one it cannot", () => {
  expect(workspaceChannels(null)).toBeUndefined();
  expect(workspaceChannels("online_dtc")).toEqual(["online_dtc"]);
  expect(workspaceChannels('["amazon","online_dtc"]')).toEqual(["amazon", "online_dtc"]);
  // A NULL sm_channel cannot be named in an IN list.
  expect(workspaceChannels('["(none)","online_dtc"]')).toBeNull();
  expect(workspaceChannels(JSON.stringify(Array.from({ length: 21 }, (_, i) => `c${i}`)))).toBeNull();
  // Marketplace channels with a dot are sendable.
  expect(workspaceChannels('["online_dtc","walmart.com"]')).toEqual(["online_dtc", "walmart.com"]);
  // Any value the contract's sm_channel pattern rejects keeps standard numbers rather than failing the read.
  expect(workspaceChannels("tiktok-shop")).toBeNull();
  expect(workspaceChannels('["online_dtc","tiktok-shop"]')).toBeNull();
});

it("names the definitions and revisions a download used, and only those", () => {
  expect(
    workspaceDefinitionsUsed([
      { ...revenue, state: "applied" },
      { ...orders, state: "standard", reason: "cross_table" },
      { metric: "total_ad_spend_summary", label: "Ad spend", revision: 2, state: "failed" },
    ]),
  ).toBe("order_net_revenue_summary v3");
  expect(workspaceDefinitionsUsed([{ ...orders, state: "changed" }])).toBe("");
});

it("names the workspace definitions a standard breakdown leaves out", () => {
  const items = [
    { metric: "order_gross_revenue_summary", label: "Gross revenue", kind: "money" },
    { metric: "order_net_revenue_summary", label: "Net revenue", kind: "money" },
  ] as const;
  expect(standardSectionNote({ order_net_revenue_summary: 3 }, "Revenue and deductions", items)).toBe(
    "Revenue and deductions uses SourceMedium's standard definitions, not the workspace Net revenue v3.",
  );
  expect(standardSectionNote({ order_count_summary: 3 }, "Revenue and deductions", items)).toBeNull();
  expect(standardSectionNote(undefined, "Revenue and deductions", items)).toBeNull();
});

it("hands the agent only this page's definitions, and treats a missing date as no coverage", () => {
  expect(
    workspaceFilters({ order_net_revenue_summary: 3, total_ad_clicks: 2 }, [
      "order_net_revenue_summary",
      "order_count_summary",
    ]),
  ).toEqual({ order_net_revenue_summary: "v3" });
  expect(earliest(["2026-09-07", "2026-09-03"])).toBe("2026-09-03");
  expect(earliest(["2026-09-07", null])).toBeNull();
  expect(earliest([])).toBeNull();
});

it("distinguishes a missing total from an explicit null and a failed read", () => {
  const fields = {
    revenue: { ...revenue, kind: "money" },
    orders: { ...orders, kind: "number" },
  } as const;
  const applied = { state: "applied" } as const;
  const empty = { days: new Map(), periods: new Map() };
  const overlay = workspaceOverlay(fields, [
    { field: "revenue", item: fields.revenue, revision: 3, outcome: applied, series: empty, absent: "0" },
    { field: "orders", item: fields.orders, revision: 5, outcome: { state: "failed" } },
  ]);
  expect(overlayTotal(overlay, false)).toEqual({ revenue: null, orders: null });
  expect(overlayTotal(overlay, true)).toEqual({ revenue: "0", orders: null });
  const explicit = workspaceOverlay(fields, [
    {
      field: "revenue",
      item: fields.revenue,
      revision: 3,
      outcome: applied,
      series: { ...empty, total: null },
      absent: "0",
    },
  ]);
  expect(overlayTotal(explicit, true)).toEqual({ revenue: null });
});
