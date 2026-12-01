import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ChartCard } from "@/components/charts/chart-card";
import { CommerceVisuals } from "./visuals";

// Inspect the actual series passed to the renderer without relying on measured SVG layout.
vi.mock("@/components/charts/chart-card", () => ({ ChartCard: vi.fn(() => null) }));

it("keeps both models' credit when the chart has more channels than fit", () => {
  const rows = [
    ["Other channels", "0", "12"],
    ["Closing channel", "0", "9"],
    ...Array.from({ length: 21 }, (_, i) => ["Opening channel " + i, "1", "0"]),
  ];
  render(
    <CommerceVisuals section="model-comparison" rows={rows}>
      {null}
    </CommerceVisuals>,
  );
  const plotted = vi.mocked(ChartCard).mock.calls[0]?.[0].data ?? [];
  expect(plotted).toHaveLength(10);
  expect(new Set(plotted.map((row) => row.label)).size).toBe(10);
  expect(plotted.at(-1)).toMatchObject({ label: "Other channels", v1: 13, v2: 12 });
  expect(["v1", "v2"].map((key) => plotted.reduce((sum, row) => sum + Number(row[key]), 0))).toEqual([21, 21]);
});
