import { act, fireEvent, render, screen } from "@testing-library/react";
import { assert, expect, it } from "vitest";
import MapShapes from "./map-shapes";

const locations = [
  { code: "TX", label: "Texas", orders: "111", href: "/geography?country=US&region=TX", intensity: 1 },
  { code: "NY", label: "New York", orders: "50", href: "/geography?country=US&region=NY", intensity: 0.45 },
];

it("scales its legend to the busiest destination and names the region under the pointer, else under focus", async () => {
  render(<MapShapes country="US" locations={locations} />);
  const map = await screen.findByRole("group", { name: /Shipping destination map/ });
  // The ramp runs from 0 to the busiest destination drawn.
  expect(screen.getByText(/^0\s*111 valid orders$/, { selector: "span" })).toBeInTheDocument();
  expect(screen.getByText("No orders")).toBeInTheDocument();
  const readout = screen.getByText("Select a destination to drill in.");

  fireEvent.pointerOver(screen.getByRole("link", { name: "Texas: 111 valid orders" }));
  expect(readout).toHaveTextContent("Texas: 111 valid orders");
  // A destination without orders is named from the boundary file, not shown as its code.
  const montana = [...map.querySelectorAll("g > title")].find(
    (title) => title.textContent === "Montana: no valid orders",
  );
  assert.isDefined(montana);
  fireEvent.pointerOver(montana);
  expect(readout).toHaveTextContent("Montana: no valid orders");

  const newYork = screen.getByRole("link", { name: "New York: 50 valid orders" });
  act(() => newYork.focus());
  fireEvent.pointerOut(map);
  // Leaving the map with the pointer keeps the keyboard focus marked and named.
  expect(readout).toHaveTextContent("New York: 50 valid orders");
  expect(map.querySelectorAll('path[stroke="var(--ring)"]')).toHaveLength(1);
  act(() => newYork.blur());
  expect(readout).toHaveTextContent("Select a destination to drill in.");
  expect(map.querySelectorAll('path[stroke="var(--ring)"]')).toHaveLength(0);
});
