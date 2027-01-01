import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { OverviewPurchases } from "./purchases";
import { formatMoney, formatPercent, EMPTY_VALUE } from "@/lib/format";

it("uses each group's own order count for its ratio", () => {
  render(
    <OverviewPurchases
      current={{
        first: { netRevenue: "300", orders: 3 },
        repeat: { netRevenue: "240", orders: 2 },
        total: { netRevenue: "510", orders: 7 },
        adSpend: "120",
      }}
      previous={null}
      currency={null}
    />,
  );
  const table = screen.getByRole("table", { name: "New vs repeat purchases" });
  const first = within(table).getByRole("row", { name: /New-customer orders/ });
  const repeat = within(table).getByRole("row", { name: /Repeat-customer orders/ });
  expect(within(first).getAllByRole("cell")[3]).toHaveTextContent(formatMoney(100));
  expect(within(repeat).getAllByRole("cell")[3]).toHaveTextContent(formatMoney(120));
  const balance = within(within(table).getByRole("row", { name: /Unclassified balance/ })).getAllByRole("cell");
  expect(balance[1]).toHaveTextContent(formatMoney(-30));
  expect(balance[2]).toHaveTextContent("2");
  expect(balance[3]).toHaveTextContent(EMPTY_VALUE);
  expect(within(table).queryByRole("columnheader", { name: "Revenue change" })).not.toBeInTheDocument();
});

it("keeps exact revenue and missing measures intact; zero orders have no ratio", () => {
  render(
    <OverviewPurchases
      current={{
        first: { netRevenue: "123456789012345678.123456789", orders: 0 },
        repeat: { netRevenue: null, orders: null },
        total: { netRevenue: null, orders: null },
        adSpend: "0",
      }}
      previous={null}
      currency={null}
      comparedTo="Prior period"
    />,
  );
  const first = screen.getByRole("row", { name: /New-customer orders/ });
  const repeat = screen.getByRole("row", { name: /Repeat-customer orders/ });
  expect(within(first).getAllByRole("cell")[1]).toHaveTextContent(formatMoney("123456789012345678.123456789"));
  expect(within(first).getAllByRole("cell")[3]).toHaveTextContent(EMPTY_VALUE);
  for (const cell of within(repeat).getAllByRole("cell").slice(1, 4)) expect(cell).toHaveTextContent(EMPTY_VALUE);
});

it("divides new customers' orders by both groups' and their revenue and orders with all ad spend, each with its own polarity", () => {
  const mix = (revenue: string, orders: number, adSpend: string | null) => ({
    first: { netRevenue: revenue, orders },
    repeat: { netRevenue: "900", orders: 9 },
    total: { netRevenue: "1200", orders: 12 },
    adSpend,
  });
  const card = (label: string) => {
    const element = document.querySelector<HTMLElement>(`[data-agent-target="${label}"]`);
    if (!element) throw new Error(`No ${label} card`);
    return element;
  };
  const { rerender } = render(
    <OverviewPurchases
      current={mix("300", 4, "120")}
      previous={mix("200", 2, "100")}
      comparedTo="Prior period"
      currency={null}
    />,
  );
  expect(within(card("New customer MER")).getByText("2.50x")).toBeInTheDocument();
  expect(within(card("Customer acquisition cost")).getByText(formatMoney(30))).toBeInTheDocument();
  // 4 of 4 + 9 orders, never of all 12: an order in neither group is in neither side.
  const share = card("New customer % of orders");
  expect(within(share).getByText(formatPercent(4 / 13))).toBeInTheDocument();
  expect(share.querySelector('[data-slot="kpi-delta"] span')?.className).not.toMatch(/success|destructive/);
  // MER rose and cost per new customer fell: both are good.
  for (const [label, change] of [
    ["New customer MER", "+25.00%"],
    ["Customer acquisition cost", "-40.00%"],
  ] as const) {
    const delta = card(label).querySelector('[data-slot="kpi-delta"]');
    expect(delta).toHaveTextContent(change);
    expect(delta?.querySelector("span")?.className).toMatch(/success/);
  }
  // Without ad spend neither ratio exists.
  rerender(<OverviewPurchases current={mix("300", 4, null)} previous={null} currency={null} />);
  for (const label of ["New customer MER", "Customer acquisition cost"])
    expect(card(label).querySelector('[data-slot="kpi-value"]')).toHaveTextContent(EMPTY_VALUE);
});

it("says why the new-customer figures are blank when no order counts as new or repeat", () => {
  const mix = (first: number, total: number) => ({
    first: { netRevenue: "0", orders: first },
    repeat: { netRevenue: "0", orders: 0 },
    total: { netRevenue: "500", orders: total },
    adSpend: "0",
  });
  const note = /None of these orders count as new or repeat purchases\. Retail, Wholesale/;
  const { rerender } = render(<OverviewPurchases current={mix(0, 5)} previous={null} currency={null} />);
  expect(screen.getByText(note)).toBeInTheDocument();
  // One counted order, or no orders at all, needs no explanation.
  for (const current of [mix(1, 5), mix(0, 0), null]) {
    rerender(<OverviewPurchases current={current} previous={null} currency={null} />);
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  }
});
