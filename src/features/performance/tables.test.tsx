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

it("shows an unavailable workspace metric as a failed load and keeps the active definition on screen", () => {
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
          workspace: {
            revisions: { workspace_net_revenue: 2, workspace_cvr: 4 },
            unavailable: ["workspace_cvr"],
          },
        },
      ]}
      filters={filters}
      group="revenue"
      currency="USD"
    />,
  );
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Custom workspace metric unavailable");
  expect(alert).toHaveTextContent("Commerce CVR");
  // A failed load uses the default error tone, not the warning surface (DESIGN.md).
  expect(alert.firstElementChild?.className).toMatch(/destructive/);
  expect(alert.firstElementChild?.className).not.toMatch(/warning/);
  // What changes how the numbers read stays on screen, outside the disclosure.
  const note = screen.getByText("Custom workspace definition active for Net revenue.");
  expect(note.closest("details")).toBeNull();
  expect(screen.getByRole("columnheader", { name: /Standard net revenue \/ order/ })).toBeInTheDocument();
});

it("names standard revenue in every ratio header that divides it, including the purchase split", () => {
  const filters: PerformanceFilters = {
    storeId: "sample-store-a",
    range: { from: "2026-09-01", to: "2026-09-07" },
    channel: null,
    grain: "day",
  };
  const source = sampleBusiness(filters).find((row) => !row.is_total);
  if (!source) throw new Error("Expected a sample business period");
  const workspace = { revisions: { workspace_net_revenue: 2 }, unavailable: [] };
  const headers = (group: "efficiency" | "purchases") => {
    const { unmount } = render(
      <BusinessTable records={[{ ...source, workspace }]} filters={filters} group={group} currency="USD" />,
    );
    const names = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    unmount();
    return names;
  };
  expect(headers("efficiency")).toEqual(
    expect.arrayContaining(["MER (standard revenue)", "Spend / standard net revenue"]),
  );
  expect(headers("purchases")).toContain("Repeat / standard net revenue");
});
