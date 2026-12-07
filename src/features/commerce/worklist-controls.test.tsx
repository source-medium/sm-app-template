import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { REPORT_FILTER_FORM_ID } from "@/lib/filters";
import { WorklistControls } from "./worklist-controls";
import { NO_WORKLIST_FILTERS } from "./worklist-filters";

// DataRegion loads on the server. This stands in for the two outcomes the controls must survive while
// the store's own values are not there: still loading, and failed (where the region renders `errorContent`).
const region = vi.hoisted(() => ({
  outcome: "loading" as "loading" | "failed",
  pending: new Promise<never>(() => {}),
}));
vi.mock("@/components/patterns/data-region", () => ({
  DataRegion: ({ errorContent }: { errorContent: ReactNode }) => {
    if (region.outcome === "failed") return <>{errorContent}</>;
    throw region.pending;
  },
}));

const applied = { ...NO_WORKLIST_FILTERS, team: "Returns", priority: "high" };
const controls = () =>
  render(
    <WorklistControls
      worklist="customer-service"
      filters={{ storeId: "a", range: { from: "2026-11-01", to: "2026-11-28" } }}
      today="2026-11-28"
      applied={applied}
    />,
  );

it("keeps the applied filters submitting with the report form while the store's values load", () => {
  region.outcome = "loading";
  const { container } = controls();
  const hidden = [...container.querySelectorAll<HTMLInputElement>("input[type=hidden]")];
  expect(hidden.map((input) => [input.name, input.value, input.getAttribute("form")])).toEqual([
    ["priority", "high", REPORT_FILTER_FORM_ID],
    ["team", "Returns", REPORT_FILTER_FORM_ID],
  ]);
  // The search and the choices that need the store's values are not there yet.
  expect(screen.queryByRole("combobox", { name: "Team" })).toBeNull();
});

it("keeps the applied filters selectable when the store's values fail to load", () => {
  region.outcome = "failed";
  controls();
  expect(screen.getByRole("combobox", { name: "Team" })).toHaveValue("Returns");
  expect(screen.getByRole("combobox", { name: "Priority" })).toHaveValue("high");
  // Nothing applied for the channel: it offers only its own "all" choice.
  expect(screen.getByRole("combobox", { name: "Channel" })).toHaveValue("");
});
