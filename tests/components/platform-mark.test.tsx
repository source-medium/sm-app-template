import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DataTable } from "@/components/patterns/data-table";
import { alignedPlatformMarks } from "@/components/patterns/platform-mark";

const BLANK = '<span aria-hidden="true" class="size-5 shrink-0 self-center"></span>';

it("keeps a blank for an unmarked name only in a list where another name has a mark", () => {
  const mixed = alignedPlatformMarks(["meta", "email", null]);
  expect(renderToStaticMarkup(mixed("meta"))).toContain("/platform-marks/meta-integration.svg");
  for (const value of ["email", null]) expect(renderToStaticMarkup(mixed(value))).toBe(BLANK);
  expect(renderToStaticMarkup(alignedPlatformMarks(["email", null])("email"))).toBe("");
});

it("marks a table column by its cells' platforms, with every row's name aligned and no other column touched", () => {
  const row = (id: string, display: string, platform?: string) => ({
    id,
    cells: { channel: { display, platform }, team: { display: "Care", platform: "email" } },
  });
  const { container } = render(
    <DataTable
      caption="Channels"
      columns={[
        { key: "channel", header: "Channel" },
        { key: "team", header: "Team" },
      ]}
      pageSize={1}
      rows={[row("a", "Email", "email"), row("b", "Meta", "meta")]}
    />,
  );
  // The marked row is on the next page, and this page already keeps its space.
  const [channel, team] = [...container.querySelectorAll("tbody td")];
  expect(screen.queryByText("Meta")).toBeNull();
  expect(channel?.querySelector(".size-5")).not.toBeNull();
  expect(channel?.querySelector("img")).toBeNull();
  expect(team?.querySelector(".size-5")).toBeNull();
});
