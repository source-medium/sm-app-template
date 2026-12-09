import { bindings, defineConfig } from "cf/config";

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
        ...Object.fromEntries(
          Object.entries(preview ? settings.preview.vars : settings.vars).map(([name, value]) => [
            name,
            bindings.text(value),
          ]),
        ),
      },
    },
  };
});
