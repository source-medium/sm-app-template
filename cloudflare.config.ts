import { bindings, defineConfig } from "cf/config";

import { readDevVars } from "./scripts/lib/dev-vars.ts";
import settings from "./worker-settings.json" with { type: "json" };

/** Reading live data with no key (docs/connect.md#connect-without-a-key). Neither value is secret. */
type WarehouseSignIn = { workloadIdentityProvider: string; serviceAccount: string };

export default defineConfig(({ mode, isPreview }) => {
  const preview = mode === "preview" || isPreview;
  const { warehouseSignIn } = settings as { warehouseSignIn?: WarehouseSignIn };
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
        // Google trusts the deployed production Worker only.
        ...(warehouseSignIn && !preview && mode !== "development"
          ? {
              SM_WAREHOUSE_SIGN_IN: bindings.text("cloudflare"),
              SM_WAREHOUSE: bindings.federatedCredential({
                provider: "gcp",
                ...warehouseSignIn,
                scopes: ["https://www.googleapis.com/auth/bigquery"],
              }),
            }
          : {}),
      },
    },
  };
});
