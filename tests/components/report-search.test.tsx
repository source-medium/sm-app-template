import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { MultiChannelFilter, SalesChannelFilter } from "@/components/patterns/multi-channel-filter";
import { ReportSearch } from "@/components/patterns/report-search";
import { TypedFilters } from "@/components/patterns/typed-filters";
import { FilterBar } from "@/components/shell/filter-bar";
import { ReportNavigationProvider } from "@/components/shell/report-navigation";
import { REPORT_FILTER_FORM_ID } from "@/lib/filters";

const { router, navigationModule } = await vi.hoisted(() => import("../helpers/navigation"));
vi.mock("next/navigation", () => navigationModule());
beforeEach(() => router.reset());

/** A report with dates, a search and multi-channel choices, as the Orders view renders them. */
function renderReport({ q = "" } = {}) {
  render(
    <ReportNavigationProvider>
      <FilterBar
        pathname="/overview"
        storeId="a"
        from="2026-09-01"
        to="2026-09-07"
        maxDate="2026-10-01"
        presets={[]}
        rangeLabel="Sep 1, 2026 – Sep 7, 2026"
      />
      <SalesChannelFilter value="amazon">
        <MultiChannelFilter channels={["amazon", "retail"]} />
      </SalesChannelFilter>
      <ReportSearch label="Find an order" placeholder="Name, number, or id" value={q} maxLength={64} />
    </ReportNavigationProvider>,
  );
  // Drafts the viewer has not applied: two channels checked and an invalid start date.
  fireEvent.click(screen.getByText("Choose multiple channels"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Retail" }));
  fireEvent.click(screen.getByRole("button", { name: /^Change dates/ }));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-09" } });
}

it("applies only the search term, over the applied report, while other drafts wait", () => {
  router.search = "store=a&from=2026-09-01&to=2026-09-07&sales_channel=amazon&cursor=next";
  renderReport();
  fireEvent.change(screen.getByRole("searchbox", { name: "Find an order" }), { target: { value: "#1001" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(router.push).toHaveBeenCalledExactlyOnceWith(
    `/overview?${new URLSearchParams({ store: "a", from: "2026-09-01", to: "2026-09-07", sales_channel: "amazon", q: "#1001" })}`,
    { scroll: false },
  );
  // The invalid start date neither blocked the search nor was checked.
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByLabelText("From")).toHaveValue("2026-09-09");
  expect(screen.getByRole("status")).toHaveTextContent("Channel changes not applied.");
});

it("applies the term with Enter instead of submitting the report form, and an empty search removes it", () => {
  router.search = "store=a&from=2026-09-01&to=2026-09-07&sales_channel=amazon&q=old";
  renderReport({ q: "old" });
  const search = screen.getByRole("searchbox", { name: "Find an order" });
  fireEvent.change(search, { target: { value: "" } });
  // A cancelled keydown stops the browser's implicit submission of the whole form.
  expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);
  expect(router.push).toHaveBeenCalledExactlyOnceWith(
    "/overview?store=a&from=2026-09-01&to=2026-09-07&sales_channel=amazon",
    { scroll: false },
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

it("applies only the dates with Apply, leaving a typed search and channel checkboxes as drafts", () => {
  router.search = "store=a&from=2026-09-01&to=2026-09-07&sales_channel=amazon&q=old";
  renderReport({ q: "old" });
  fireEvent.change(screen.getByRole("searchbox", { name: "Find an order" }), { target: { value: "new" } });
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-02" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(router.push).toHaveBeenCalledExactlyOnceWith(
    "/overview?store=a&from=2026-09-02&to=2026-09-07&sales_channel=amazon&q=old",
    { scroll: false },
  );
});

it("checks only its own fields, so an invalid one waits and another control's draft never blocks it", () => {
  router.search = "store=a&from=2026-09-01&to=2026-09-07";
  render(
    <ReportNavigationProvider>
      <FilterBar pathname="/overview" storeId="a" from="2026-09-01" to="2026-09-07" maxDate="2026-10-01" presets={[]} />
      <TypedFilters>
        <label>
          Through completed month
          <input name="as_of" required form={REPORT_FILTER_FORM_ID} />
        </label>
        <button type="submit" form={REPORT_FILTER_FORM_ID}>
          Apply month
        </button>
        <button type="button">Clear month</button>
      </TypedFilters>
    </ReportNavigationProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply month" }));
  expect(screen.getByLabelText("Through completed month")).toBeInvalid();
  expect(router.push).not.toHaveBeenCalled();
  // A button that does not submit applies nothing.
  fireEvent.change(screen.getByLabelText("Through completed month"), { target: { value: "2026-08" } });
  fireEvent.click(screen.getByRole("button", { name: "Clear month" }));
  expect(router.push).not.toHaveBeenCalled();
  // The empty month is not the dates' business.
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-03" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/overview?store=a&from=2026-09-03&to=2026-09-07", {
    scroll: false,
  });
});
