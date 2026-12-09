import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig } from "@/lib/config/env.server";
import pkg from "../../package.json";
import settings from "../../worker-settings.json";
import config from "../../cloudflare.config";

const production = config({ mode: "production", isPreview: false });
const preview = config({ mode: "preview", isPreview: true });

describe("hosted preview configuration", () => {
  it("requires live data in previews", () => {
    expect(preview.worker.env).toMatchObject({ APP_REQUIRE_LIVE: { type: "text", value: "true" } });
    expect(parseConfig(settings.preview.vars)).toMatchObject({ status: "error" });
  });
  it("separates preview and production Workers and keeps production version URLs disabled", () => {
    expect(preview.worker.name).toBe(settings.name + "-preview");
    expect(production.worker.previewUrls).toBe(false);
    expect(pkg.scripts["deploy:preview"]).toContain("cf previews deploy --mode preview --prebuilt");
  });
});

describe("workerd tests", () => {
  /** One sentence naming the file and the fix when the vitest workerd runtime differs from the Worker's. */
  const runtimeDrift = (vitest: string, worker: { compatibility_date: string; compatibility_flags: string[] }) => {
    const date = /compatibilityDate: "([^"]*)"/.exec(vitest)?.[1];
    const list = /compatibilityFlags: \[([^\]]*)\]/.exec(vitest)?.[1] ?? "";
    const flags = Array.from(list.matchAll(/"([^"]+)"/g), (match) => match[1]);
    return date === worker.compatibility_date && JSON.stringify(flags) === JSON.stringify(worker.compatibility_flags)
      ? []
      : [
          "`vitest.config.mts` runs workerd unlike `cloudflare.config.ts`; copy the Worker's compatibility date and flags.",
        ];
  };

  it("names the file and the fix when the date or flags drift", () => {
    const worker = { compatibility_date: "2026-01-01", compatibility_flags: ["nodejs_compat"] };
    expect(runtimeDrift('compatibilityDate: "2026-01-01", compatibilityFlags: ["nodejs_compat"]', worker)).toEqual([]);
    expect(runtimeDrift('compatibilityDate: "2025-12-31", compatibilityFlags: ["nodejs_compat"]', worker)).toHaveLength(
      1,
    );
    expect(runtimeDrift('compatibilityDate: "2026-01-01", compatibilityFlags: []', worker)).toHaveLength(1);
  });

  it("run on the deployed Worker's compatibility date and flags", () => {
    expect(
      runtimeDrift(readFileSync("vitest.config.mts", "utf8"), {
        compatibility_date: production.worker.compatibilityDate,
        compatibility_flags: production.worker.compatibilityFlags,
      }),
    ).toEqual([]);
  });
});
