import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense, use } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ReportControls } from "@/components/shell/report-controls";
import { ReportNavigationProvider } from "@/components/shell/report-navigation";

const { router, navigationModule } = await vi.hoisted(() => import("../helpers/navigation"));
vi.mock("next/navigation", () => navigationModule());
beforeEach(() => router.reset());

function Streamed({ text }: { text: Promise<string> }) {
  return use(text);
}

it("shows each applied filter as its own chip, and the chips are the button's name", async () => {
  let resolve: (text: string) => void = () => {};
  const channels = new Promise<string>((done) => (resolve = done));
  await act(async () =>
    render(
      <ReportNavigationProvider>
        <ReportControls
          summary={[
            <Suspense key="channel" fallback="Loading channels">
              <Streamed text={channels} />
            </Suspense>,
            null,
            false,
            "Daily values",
            undefined,
          ]}
        >
          <label>
            Period <input />
          </label>
        </ReportControls>
      </ReportNavigationProvider>,
    ),
  );
  // Empty entries are dropped; a chip that is still loading says so, and the name follows it.
  expect(screen.getByRole("button", { name: "Filters: Loading channels · Daily values" })).toBeInTheDocument();
  await act(async () => resolve("Amazon, Online DTC"));
  const toggle = screen.getByRole("button", { name: "Filters: Amazon, Online DTC · Daily values" });
  expect([...toggle.querySelectorAll('[data-slot="applied-filter"]')].map((chip) => chip.textContent)).toEqual([
    "Amazon, Online DTC",
    "· Daily values",
  ]);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
});
