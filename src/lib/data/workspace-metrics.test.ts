import { expect, it } from "vitest";
import { workspaceSummary, workspaceUnavailableNotice } from "./workspace-metrics";

it("describes active workspace definitions in store-owner language without version jargon", () => {
  expect(workspaceSummary({ revisions: { workspace_net_revenue: 3 }, unavailable: [] })).toBe(
    "Custom workspace definition active for Net revenue.",
  );
  expect(
    workspaceSummary({
      revisions: { workspace_net_revenue: 3, workspace_cvr: 5 },
      unavailable: [],
    }),
  ).toBe("Custom workspace definitions active for Net revenue and Commerce CVR.");
  expect(
    workspaceSummary({
      revisions: { workspace_net_revenue: 3, workspace_cvr: 5 },
      unavailable: ["workspace_cvr"],
    }),
  ).toBe("Custom workspace definition active for Net revenue.");
  expect(
    workspaceSummary({
      revisions: { workspace_cvr: 5 },
      unavailable: ["workspace_cvr"],
    }),
  ).toBeNull();
});

it("names the workspace metrics that failed to load, in a fixed order", () => {
  expect(workspaceUnavailableNotice({ revisions: { workspace_cvr: 2 }, unavailable: [] })).toBeNull();
  expect(workspaceUnavailableNotice({ revisions: { workspace_cvr: 2 }, unavailable: ["workspace_cvr"] })).toEqual({
    title: "Custom workspace metric unavailable",
    remedy: "Could not load the workspace definition for Commerce CVR. Reload the page to try again.",
  });
  expect(
    workspaceUnavailableNotice(
      {
        revisions: { workspace_net_revenue: 3, workspace_cvr: 2 },
        unavailable: ["workspace_cvr", "workspace_net_revenue"],
      },
      "Previous 28 days",
    ),
  ).toEqual({
    title: "Previous 28 days: custom workspace metric unavailable",
    remedy: "Could not load the workspace definition for Net revenue and Commerce CVR. Reload the page to try again.",
  });
});
