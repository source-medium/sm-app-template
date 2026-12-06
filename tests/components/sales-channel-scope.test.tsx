import { isValidElement, type ReactElement } from "react";
import { expect, it } from "vitest";
import { SalesChannelScope } from "@/components/patterns/sales-channel-scope";

/** The streamed part of a scope with no selection, awaited as the server renders it. */
async function streamed(roster: Promise<string[]>) {
  const boundary = SalesChannelScope({ selection: null, roster });
  if (!isValidElement<{ children: ReactElement<{ roster: Promise<string[]> }> }>(boundary))
    throw new Error("Expected a Suspense boundary");
  const child = boundary.props.children;
  return (child.type as (props: { roster: Promise<string[]> }) => Promise<string>)(child.props);
}

it("names a selection at once, without waiting for the roster", () => {
  expect(SalesChannelScope({ selection: '["amazon","online_dtc"]', roster: new Promise(() => {}) })).toBe(
    "Amazon, Online DTC",
  );
});

it("names no selection by the roster's channels once it loads, and generically when it fails", async () => {
  await expect(streamed(Promise.resolve(["amazon", "online_dtc"]))).resolves.toBe("Amazon, Online DTC");
  await expect(streamed(Promise.reject(new Error("warehouse down")))).resolves.toBe("All sales channels");
});
