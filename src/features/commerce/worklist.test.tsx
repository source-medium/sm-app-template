import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { CommerceWorklist } from "./worklist";

const header = (name: string) => screen.queryByRole("columnheader", { name: new RegExp("^" + name) });

it("totals each billing status before its 50-row list, per currency", () => {
  const failed = Array.from({ length: 50 }, (_, i) => [
    "Failed",
    "CH-" + i,
    "2026-11-30",
    "USD",
    "10",
    "card_declined",
    "Unknown",
    "53",
    "CAD:7.5;USD:521",
  ]);
  render(
    <CommerceWorklist
      section="billing-queue"
      rows={[...failed, ["Scheduled", "CH-S", "2026-12-01", "EUR", "5", "Unknown", "Unknown", "1", "EUR:5"]]}
    />,
  );
  expect(screen.getByText("53 failed charges · CA$7.50 · $521.00 · showing newest 50")).toBeVisible();
  expect(screen.getByText("1 charge scheduled in the next 30 days · €5.00")).toBeVisible();
  // The totals are said once, not as table columns.
  expect(header("Charges in status")).toBeNull();
  expect(header("Amount due in status")).toBeNull();
});

it("prints one-decimal percentages with one decimal", () => {
  render(<CommerceWorklist section="first-renewal" rows={[["2026-01-01", "120", "95", "79.2"]]} />);
  expect(screen.getByRole("cell", { name: "79.2" })).toBeVisible();
});

it("names variants without eligible stock and variants sold only through other sources", () => {
  const { unmount } = render(
    <CommerceWorklist section="renewal-stock" rows={[["Tote", "Natural", "6", "Unknown", "Unknown", "2026-12-03"]]} />,
  );
  expect(screen.getAllByText("Unknown · no eligible stock position")).toHaveLength(2);
  unmount();
  render(
    <CommerceWorklist
      section="stock-cover"
      rows={[
        ["Tote", "Natural", "10", "0", "20", "Unknown"],
        ["Bag", "SKU-2", "5", "0", "0", "Unknown"],
      ]}
    />,
  );
  expect(screen.getByText("Sold only through other sources")).toBeVisible();
  expect(screen.getByText("No recent sales")).toBeVisible();
});

it("says how current the open orders are and how many closed tickets have no close time", () => {
  const { unmount } = render(
    <CommerceWorklist
      section="fulfillment"
      rows={[["#1001", "Tote", "Unfulfilled", "1", "30", "2026-12-01 14:40:00+00"]]}
    />,
  );
  expect(screen.getByText("Includes Shopify updates through Dec 1, 2026, 2:40 PM UTC.")).toBeVisible();
  expect(header("Shopify updates through")).toBeNull();
  unmount();
  const quality = ["gorgias", "Care", "email", "6", "3", "6.0", "33.3", "4.5", "2", "33.3"];
  const { container } = render(<CommerceWorklist section="service-quality" rows={[[...quality, "81"]]} />);
  expect(
    screen.getByText("81 closed tickets created in this period have no close time and are not counted."),
  ).toBeVisible();
  expect(within(container).getByRole("columnheader", { name: /^Median resolution, agent-handled/ })).toBeVisible();
  expect(header("Closed without close time")).toBeNull();
});

it("says when a list had more rows than it shows, and only then", () => {
  const row = ["Unknown", "Product", "Variant", "Monthly", "3"];
  const { rerender } = render(<CommerceWorklist section="cancel-reasons" rows={[row]} truncated />);
  expect(screen.getByText("Showing the first 1; the rest are not listed.")).toBeVisible();
  rerender(<CommerceWorklist section="cancel-reasons" rows={[row]} />);
  expect(screen.queryByText(/the rest are not listed/)).toBeNull();
});
