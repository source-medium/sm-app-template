import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import cloudflareConfig from "../../cloudflare.config";
import { configuredSecretValues, parseDotenv, readDevVars } from "../../scripts/lib/environment";
import workerSettings from "../../worker-settings.json" with { type: "json" };

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "sm-env-scan-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

describe("build scan credential sources", () => {
  it("scans connection bundles and their embedded key in injected and local settings", () => {
    const key = "synthetic-connection-key-".repeat(12);
    const bundle = Buffer.from(JSON.stringify({ version: 1, values: { SM_APP_KEY: key } })).toString("base64");
    for (const local of [false, true]) {
      if (local) writeFileSync(join(directory, ".env.local"), `SM_CONNECTION=${bundle}\n`);
      const values = configuredSecretValues(directory, local ? {} : { SM_CONNECTION: bundle });
      expect(values).toEqual([bundle, bundle.slice(40, 120), key, key.slice(40, 120)]);
    }
    expect(configuredSecretValues(directory, { SM_CONNECTION: "malformed-connection-value" })).toContain(
      "malformed-connection-value",
    );
  });

  it("scans injected credentials even without a local env file", () => {
    const key = "synthetic-environment-key-".repeat(12);
    const password = "synthetic-password-0123456789";
    const values = configuredSecretValues(directory, {
      SM_APP_KEY: key,
      APP_BASIC_AUTH: `viewer:${password}`,
      PATH: "not-a-secret-to-scan",
    });
    expect(values).toEqual([key, key.slice(40, 120), `viewer:${password}`, password]);
  });

  it("keeps overridden local secrets in the scan and ignores the public example", () => {
    const local = "local-synthetic-password-0123456789";
    const injected = "cloud-synthetic-password-0123456789";
    writeFileSync(join(directory, ".env.local"), `APP_BASIC_AUTH=viewer:${local}\n`);
    writeFileSync(join(directory, ".env.example"), "APP_BASIC_AUTH=viewer:example-password-0123456789\n");
    expect(configuredSecretValues(directory, { APP_BASIC_AUTH: `viewer:${injected}` })).toEqual([
      `viewer:${injected}`,
      injected,
      `viewer:${local}`,
      local,
    ]);
  });

  it("ignores absent and short fragments that would match ordinary bundle text", () => {
    expect(configuredSecretValues(directory, {})).toEqual([]);
    expect(configuredSecretValues(directory, { SM_APP_KEY: "short", APP_BASIC_AUTH: "u:p" })).toEqual([]);
  });
});

describe("Worker preview runtime values", () => {
  it("parses dotenv lines with export prefixes, quotes, blanks and comments", () => {
    const text = '# note\nexport A=1\nB="two words"\nC=\n\nnot a line\n D = spaced \nE=value # note\nF="it\'s"\n';
    expect(parseDotenv(text)).toEqual({ A: "1", B: "two words", C: "", D: "spaced", E: "value", F: "it's" });
    // Windows editors may write a byte-order mark and CRLF line endings.
    expect(parseDotenv("\uFEFFSM_APP_KEY=first\r\nAPP_BASIC_AUTH=viewer:pass\r\n")).toEqual({
      SM_APP_KEY: "first",
      APP_BASIC_AUTH: "viewer:pass",
    });
  });

  it("declares local auth for workerd without putting its value in a build or changing release bindings", () => {
    writeFileSync(join(directory, ".dev.vars"), "APP_BASIC_AUTH=viewer:synthetic-password\nASSETS=invalid");
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(directory);
    try {
      const envFor = (mode: string) => cloudflareConfig({ mode, isPreview: false }).worker.env;
      expect(envFor("development")).toEqual({ ASSETS: { type: "assets" }, APP_BASIC_AUTH: { type: "secret" } });
      expect(envFor("production")).not.toHaveProperty("APP_BASIC_AUTH");
      expect(envFor("preview")).not.toHaveProperty("APP_BASIC_AUTH");
    } finally {
      cwd.mockRestore();
    }
  });

  it("signs in without a key only on the deployed production Worker", () => {
    const signIn = {
      workloadIdentityProvider: "projects/1/locations/global/workloadIdentityPools/customer-apps/providers/cf-a",
      serviceAccount: "app-0123456789@sm-example.iam.gserviceaccount.com",
    };
    Object.assign(workerSettings, { warehouseSignIn: signIn });
    try {
      const envFor = (mode: string, isPreview = false) => cloudflareConfig({ mode, isPreview }).worker.env;
      expect(envFor("production")).toMatchObject({
        SM_WAREHOUSE_SIGN_IN: { type: "text", value: "cloudflare" },
        SM_WAREHOUSE: { type: "federated-credential", provider: "gcp", ...signIn },
      });
      for (const env of [envFor("development"), envFor("preview"), envFor("production", true)])
        expect(Object.keys(env).filter((name) => name.startsWith("SM_WAREHOUSE"))).toEqual([]);
    } finally {
      delete (workerSettings as { warehouseSignIn?: unknown }).warehouseSignIn;
    }
    expect(cloudflareConfig({ mode: "production", isPreview: false }).worker.env).not.toHaveProperty("SM_WAREHOUSE");
  });

  it("uses cf development file precedence and reports absent Worker configuration", () => {
    expect(readDevVars(directory)).toBeNull();
    writeFileSync(join(directory, ".env.local"), "APP_BASIC_AUTH=viewer:local-synthetic-password-0123456789\n");
    expect(readDevVars(directory)).toBeNull();
    writeFileSync(join(directory, ".dev.vars"), "APP_STORE_ID=store_1\n");
    expect(readDevVars(directory)).toEqual({ APP_STORE_ID: "store_1" });
    writeFileSync(join(directory, ".dev.vars.development"), "APP_REQUIRE_LIVE=true\n");
    expect(readDevVars(directory)).toEqual({ APP_REQUIRE_LIVE: "true" });
  });
});

describe("scripts under react-server conditions", () => {
  it("load the modules pnpm dev and pnpm diagnose import", () => {
    // app.config.ts's navigation icons cannot load under these conditions, so shared data modules must not import it.
    const modules = [
      "./src/lib/config/env.server.ts",
      "./src/lib/data/warehouse.server.ts",
      "./src/lib/data/connection-report.ts",
      "./scripts/lib/environment.ts",
    ];
    const code = `Promise.all(${JSON.stringify(modules)}.map((path) => import(path))).then(() => console.log("loaded"))`;
    const tsx = createRequire(import.meta.url).resolve("tsx/cli");
    const result = spawnSync(process.execPath, [tsx, "--conditions=react-server", "-e", code], { encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.stdout.trim()).toBe("loaded");
  });
});
