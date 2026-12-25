import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReportHeader } from "@/components/shell/report-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { REPORT_FILTER_FORM_ID } from "@/lib/filters";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const props = {
  title: "Revenue",
  description: "Published sales",
  pathname: "/overview",
  params: {},
  dates: true,
  agentFilters: {},
  agentOmissions: [],
  sources: [],
};

it("keeps dictionary input on a title change but resets it for a different report context", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      mode: "sample",
      fields: [{ name: "order_id", type: "STRING", description: null }],
      truncated: false,
    }),
  );
  try {
    const header = (title: string, storeId: string) => (
      <ReportHeader
        {...props}
        mode="sample"
        title={title}
        storeId={storeId}
        sources={[{ relation: "obt_orders", scope: "One order per row" }]}
      />
    );
    const { rerender } = render(header("Revenue", "a"), { wrapper: TooltipProvider });
    fireEvent.click(screen.getByRole("button", { name: "About this data" }));
    const search = await screen.findByPlaceholderText("Name, type, or description");
    fireEvent.change(search, { target: { value: "order" } });
    rerender(header("Revenue by order", "a"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Revenue by order");
    expect(screen.getByPlaceholderText("Name, type, or description")).toHaveValue("order");
    expect(request).toHaveBeenCalledTimes(1);
    rerender(header("Revenue by order", "b"));
    expect(screen.queryByRole("dialog")).toBeNull();
  } finally {
    request.mockRestore();
  }
});

it("keeps an unknown currency beside the report title and says nothing when it is known", () => {
  const { container, rerender } = render(<ReportHeader {...props} mode="live" storeId="a" />, {
    wrapper: TooltipProvider,
  });
  const trust = () => container.querySelector('[data-slot="report-trust"]');
  expect(trust()).toHaveTextContent("Currency unknown; amounts are unlabeled");
  expect(screen.getByRole("heading", { name: "Revenue" }).parentElement).toContainElement(trust() as HTMLElement);
  rerender(<ReportHeader {...props} mode="live" storeId="a" currency="CAD" />);
  expect(trust()).toBeNull();
  // Each store carries its own currency there, and with no store no amounts are shown.
  rerender(<ReportHeader {...props} mode="live" storeId="a" allStores />);
  expect(trust()).toBeNull();
  rerender(<ReportHeader {...props} mode="live" />);
  expect(trust()).toBeNull();
});

it("offers Refresh to every viewer except a public demo visitor", () => {
  const { rerender } = render(<ReportHeader {...props} mode="live" storeId="a" />, { wrapper: TooltipProvider });
  expect(screen.getByRole("button", { name: "Refresh data" })).toBeInTheDocument();
  rerender(<ReportHeader {...props} mode="live" storeId="a" canRefresh={false} />);
  expect(screen.queryByRole("button", { name: "Refresh data" })).toBeNull();
});

it("copies native-history presentation choices while retaining resolved store and date defaults", async () => {
  const original = window.location.href;
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  try {
    window.history.replaceState(null, "", "/overview?metric=spend&show_trends=all&store=unapplied");
    render(
      <ReportHeader
        {...props}
        mode="sample"
        storeId="resolved-store"
        params={{ metric: "revenue", range: "last-28-days" }}
        clientPresentationParams={["metric", "show_trends"]}
        view={{
          range: { from: "2026-09-01", to: "2026-09-28" },
          issue: null,
          derived: {},
          live: { from: null, to: null, range: null },
          fixed: { from: "2026-09-01", to: "2026-09-28", range: "last-28-days" },
        }}
      />,
      { wrapper: TooltipProvider },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const copied = new URL(writeText.mock.calls[0]?.[0] ?? "");
    expect(Object.fromEntries(copied.searchParams)).toEqual({
      store: "resolved-store",
      from: "2026-09-01",
      to: "2026-09-28",
      // The pinned dates name the preset they are, so comparisons keep its meaning.
      range: "last-28-days",
      metric: "spend",
      show_trends: "all",
    });
    await screen.findByText("Report link copied.");
    window.history.replaceState(null, "", "/overview?metric=revenue");
    fireEvent.click(screen.getByRole("button", { name: /^(Copy link|Link copied)$/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(new URL(writeText.mock.calls[1]?.[0] ?? "").searchParams.has("show_trends")).toBe(false);
  } finally {
    window.history.replaceState(null, "", original);
  }
});

it.each(["?baseline=b", "?metric=spend&baseline=b"])(
  "copies the displayed chart default from its associated form, preserving applied scope (%s)",
  async (query) => {
    const original = window.location.href;
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    try {
      window.history.replaceState(null, "", `/overview${query}`);
      render(
        <>
          <ReportHeader
            {...props}
            mode="sample"
            storeId="resolved-store"
            clientPresentationParams={["metric", "baseline"]}
            view={{
              range: { from: "2026-09-01", to: "2026-09-28" },
              issue: null,
              derived: {},
              live: { from: null, to: null, range: null },
              fixed: { from: "2026-09-01", to: "2026-09-28", range: null },
            }}
          />
          <form id={REPORT_FILTER_FORM_ID}>
            <input name="store" defaultValue="draft-store" />
            <input name="from" defaultValue="2020-01-01" />
          </form>
          <input type="hidden" name="metric" value="revenue" form={REPORT_FILTER_FORM_ID} />
        </>,
        { wrapper: TooltipProvider },
      );
      fireEvent.click(await screen.findByRole("button", { name: "Share" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
      expect(Object.fromEntries(new URL(writeText.mock.calls[0]?.[0] ?? "").searchParams)).toEqual({
        store: "resolved-store",
        from: "2026-09-01",
        to: "2026-09-28",
        metric: "revenue",
        baseline: "b",
      });
      expect(window.location.search).toBe(query);
    } finally {
      window.history.replaceState(null, "", original);
      vi.unstubAllGlobals();
    }
  },
);
