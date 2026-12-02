import { expect, it, vi } from "vitest";
import { storeSourcesHref } from "./store-sources.server";

it("opens the managed workspace and carries the exact store key through the URL", () => {
  vi.stubEnv("SM_HOSTING", "managed-dev");
  vi.stubEnv("SM_DATA_API_URL", "https://urchin.test/api/app-data/v1");
  const href = storeSourcesHref("store & branch", { mode: "live", viewer: { kind: "developer" } });
  expect(href).toBe("https://urchin.test/app/store-sources?store=store+%26+branch");
});
it("keeps public demo visitors out of private connector management", () => {
  expect(
    storeSourcesHref("democo", {
      mode: "live",
      viewer: {
        kind: "sourcemedium",
        access: "public",
        organizationId: "demo-org",
        userId: null,
        email: null,
        name: null,
      },
    }),
  ).toBeNull();
});
