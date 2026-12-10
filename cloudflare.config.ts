import { bindings, defineConfig } from "cf/config";

import { readDevVars } from "./scripts/lib/dev-vars.ts";
import settings from "./worker-settings.json" with { type: "json" };

export default defineConfig(({ mode, isPreview }) => {
  const preview = mode === "preview" || isPreview;
  return {
    worker: {
      name: preview ? `${settings.name}-preview` : settings.name,
      entrypoint: "./worker.ts",
      compatibilityDate: "2026-06-30",
      compatibilityFlags: ["nodejs_compat"],
      workersDev: !preview,
      previewUrls: preview,
      observability: { logs: { enabled: true } },
      assets: {
        htmlHandling: "none",
        notFoundHandling: "none",
        runWorkerFirst: ["/*", "!/_next/static/*"],
      },
      env: {
        ASSETS: bindings.assets(),
        ...(mode === "development"
          ? Object.fromEntries(
              Object.keys(readDevVars(process.cwd()) ?? {})
                .filter((key) => key !== "ASSETS")
                .map((key) => [key, bindings.secret()]),
            )
          : Object.fromEntries(
              Object.entries(preview ? settings.preview.vars : settings.vars).map(([name, value]) => [
                name,
                bindings.text(value),
              ]),
            )),
      },
    },
  };
});
