import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SectionBoundary } from "@/components/patterns/section-boundary";

afterEach(() => vi.restoreAllMocks());

function Billing(): React.ReactNode {
  throw new TypeError("Cannot read properties of undefined (reading 'amount')");
}

it("keeps a code fault inside its section, with its heading, while the other sections render", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  render(
    <>
      <section>
        <SectionBoundary heading="Upcoming charges and failed payments">
          <Billing />
        </SectionBoundary>
      </section>
      <section>
        <SectionBoundary heading="Collected subscription revenue">
          <p>Collected net of refunds</p>
        </SectionBoundary>
      </section>
    </>,
  );
  expect(screen.getByRole("heading", { name: "Upcoming charges and failed payments" })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("This section could not load");
  // Production redacts server messages; the section never shows the raw one.
  expect(screen.getByRole("alert")).not.toHaveTextContent("reading 'amount'");
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  expect(screen.getByText("Collected net of refunds")).toBeInTheDocument();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});
