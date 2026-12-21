import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { BusinessTable } from "./tables";
import { sampleBusiness } from "./sample";
import type { PerformanceFilters } from "./queries";

it("sorts money numerically in both directions and keeps missing values last", () => {
  const filters: PerformanceFilters = {
    storeId: "sample-store-a",
    range: { from: "2026-09-01", to: "2026-09-07" },
    channel: null,
    grain: "day",
  };
  const source = sampleBusiness(filters).find((row) => !row.is_total);
  if (!source) throw new Error("Expected a sample business period");
  render(
    <BusinessTable
      records={["10.01", "9.5", "1.09", "1.1", "-2", null].map((revenue, index) => ({
        ...source,
        period_date: `2026-09-0${index + 1}`,
        revenue,
      }))}
      filters={filters}
      group="revenue"
      currency="USD"
    />,
  );
  const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers.slice(0, 4)).toEqual(["Period", "Net revenue", "Orders", "Net revenue / order"]);
  const revenueIndex = headers.indexOf("Net revenue");
  const values = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[revenueIndex]?.textContent);
  fireEvent.click(screen.getByRole("button", { name: "Net revenue" }));
  expect(values()).toEqual(["$10.01", "$9.50", "$1.10", "$1.09", "-$2.00", "—"]);
  fireEvent.click(screen.getByRole("button", { name: "Net revenue" }));
  expect(values()).toEqual(["-$2.00", "$1.09", "$1.10", "$9.50", "$10.01", "—"]);
});

it("shows a failed workspace read as a failed load and keeps the definitions in use on screen", () => {
  const filters: PerformanceFilters = {
    storeId: "sample-store-a",
    range: { from: "2026-09-01", to: "2026-09-07" },
    channel: null,
    grain: "day",
  };
  const source = sampleBusiness(filters).find((row) => !row.is_total);
  if (!source) throw new Error("Expected a sample business period");
  render(
    <BusinessTable
      records={[
        {
          ...source,
          period_date: "2026-09-01",
          conversion_rate: null,
          workspace: [
            { metric: "order_net_revenue_summary", label: "Net revenue", revision: 2, state: "applied" },
            { metric: "website_sessions_summary_order_rate", label: "Conversion rate", revision: 4, state: "failed" },
          ],
        },
      ]}
      filters={filters}
      group="revenue"
      currency="USD"
    />,
  );
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Custom workspace metric unavailable");
  expect(alert).toHaveTextContent("Conversion rate");
  // A failed load uses the default error tone, not the warning surface (DESIGN.md).
  expect(alert.firstElementChild?.className).toMatch(/destructive/);
  expect(alert.firstElementChild?.className).not.toMatch(/warning/);
  // What changes how the numbers read stays on screen, outside the disclosure.
  const note = screen.getByText("Workspace definition in use: Net revenue v2.");
  expect(note.closest("details")).toBeNull();
  expect(screen.getByRole("columnheader", { name: "Conversion rate" })).toBeInTheDocument();
});

it("divides the numbers on screen: ratios follow a replaced input and keep their plain headers", () => {
  const filters: PerformanceFilters = {
    storeId: "sample-store-a",
    range: { from: "2026-09-01", to: "2026-09-07" },
    channel: null,
    grain: "day",
  };
  const source = sampleBusiness(filters).find((row) => !row.is_total);
  if (!source) throw new Error("Expected a sample business period");
  const workspace = [
    { metric: "order_net_revenue_summary", label: "Net revenue", revision: 2, state: "applied" },
    { metric: "total_ad_spend_summary", label: "Ad spend", revision: 1, state: "standard", reason: "cross_table" },
  ] as const;
  render(
    <BusinessTable
      records={[{ ...source, revenue: "300", spend: "100", workspace }]}
      filters={filters}
      group="efficiency"
      currency="USD"
    />,
  );
  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(
    expect.arrayContaining(["MER", "Spend / net revenue"]),
  );
  expect(
    screen.getByText(/Ad spend uses the standard definition here because it reads a different table/),
  ).toBeInTheDocument();
  const row = screen.getAllByRole("row").find((item) => item.textContent?.includes("3.00x"));
  expect(row).toBeDefined();
});
