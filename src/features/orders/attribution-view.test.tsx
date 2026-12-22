import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { toOrderAttribution } from "./attribution";
import { AttributionView } from "./attribution-view";

const touch = (evidence_source: string, sm_marketing_channel: string) => ({
  evidence_type: "traffic_source_candidate",
  evidence_source,
  sm_marketing_channel,
  sm_utm_source: null,
  sm_utm_medium: null,
  sm_attribution_inference_method: null,
  sm_utm_final_source_priority: null,
  winner_count: "0",
  signal_count: "2",
});

it("marks each channel it names, and keeps the first and last touch's names in line", () => {
  Element.prototype.scrollIntoView = vi.fn();
  const rows = [touch("mta_first_touch", "meta"), touch("mta_last_touch", "organic_search")];
  render(<AttributionView data={toOrderAttribution(rows, false)} />);
  const [first, last] = screen.getByTestId("order-answers").querySelectorAll("dd");
  expect(first).toHaveTextContent("Meta");
  expect(first?.querySelector("img")).not.toBeNull();
  expect(last).toHaveTextContent("Organic search");
  expect(last?.querySelector("img")).toBeNull();
  expect(last?.querySelector(".size-5:empty")).not.toBeNull();
  // The evidence below names the channel the same way, with its mark.
  const evidence = screen.getAllByText("Marketing channel").map((term) => term.nextElementSibling);
  expect(evidence[0]).toHaveTextContent("Meta");
  expect(evidence[0]?.querySelector("img")).not.toBeNull();
});
