import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import pkg from "../../package.json";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const checks = ["check", "test:secrets", "test:browser", "smoke:worker"];

/** The Cloudflare account cf reads: Worker names, the latest deployment's versions and their bindings. */
type Account = {
  scripts: string[];
  versions?: Record<string, { name: string; type: string }[]>;
  /** Every read fails, as with an outage or a token that cannot read Workers. */
  unreachable?: boolean;
};
const NEW_WORKER: Account = { scripts: [] };
/** What the checked build declares (worker.config.json `env`). */
const BUILD = { name: "sm-app", env: { ASSETS: { type: "assets" }, APP_ENVIRONMENT: { type: "text" } } };
const search = (mode: string) =>
  `cf workers scripts search --name sm-app --order-by name --per-page 100 --page 1 --mode ${mode}`.split(" ");

// Execute the actual package scripts. Replace only subprocess boundaries so
// failures cannot contact Cloudflare and do not run five real builds per test.
function deploy(
  script: "deploy" | "deploy:preview" | "deploy:preview-base",
  failure = "",
  args = "",
  account: Account = NEW_WORKER,
) {
  const dir = mkdtempSync(join(tmpdir(), "sm-deploy-command-"));
  directories.push(dir);
  const log = join(dir, "calls.jsonl");
  writeFileSync(log, "");
  writeFileSync(join(dir, "account.json"), JSON.stringify(account));
  const stub = join(dir, "command.cjs");
  writeFileSync(
    stub,
    `
    const { appendFileSync } = require('node:fs');
    const fs = require('node:fs');
    const path = require('node:path');
    const [command, ...args] = process.argv.slice(2);
    const project = process.env.SM_RELEASE_PROJECT;
    if (command === 'pnpm' && args[0] === 'test:secrets') {
      fs.writeFileSync(path.join(project, 'checked'), 'verified');
      const output = path.join(project, '.cloudflare/output/v1/workers/default');
      fs.mkdirSync(output, { recursive: true });
      fs.writeFileSync(path.join(output, 'worker.config.json'), ${JSON.stringify(JSON.stringify(BUILD))});
    }
    if (command === 'pnpm' && args[0] === 'smoke:worker') {
      fs.writeFileSync(path.join(process.cwd(), 'checked'), 'concurrent build');
      if (fs.readFileSync(path.join(project, 'checked'), 'utf8') !== 'verified') process.exit(90);
    }
    if (command === 'cf') {
      if (fs.readFileSync('checked', 'utf8') !== 'verified') process.exit(91);
    }
    if (command === 'cf' && args[0] === 'workers') {
      const account = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, "account.json"))}, 'utf8'));
      if (account.unreachable) {
        appendFileSync(${JSON.stringify(log)}, JSON.stringify([command, ...args]) + String.fromCharCode(10));
        process.stderr.write('Cloudflare API unavailable');
        process.exit(1);
      }
      const versions = Object.keys(account.versions ?? {});
      const result = { scripts: account.scripts.map((script_name) => ({ script_name })),
        deployments: { deployments: versions.length ? [{ versions: versions.map((version_id) => ({ version_id, percentage: 100 })) }] : [] },
        versions: { bindings: (account.versions ?? {})[args[3]] } }[args[1]];
      process.stdout.write(JSON.stringify(result));
    } else if (command === 'cf') {
      fs.writeFileSync(${JSON.stringify(join(dir, "upload-project"))}, process.cwd());
    }
    appendFileSync(${JSON.stringify(log)}, JSON.stringify([command, ...args]) + String.fromCharCode(10));
    process.exit(command === 'pnpm' && args.join(' ') === ${JSON.stringify(failure)} ? 37 : 0);
  `,
  );
  for (const command of ["pnpm", "cf"]) {
    const shim = join(dir, command + (process.platform === "win32" ? ".cmd" : ""));
    const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
    writeFileSync(
      shim,
      process.platform === "win32"
        ? `@echo off\r\n"${process.execPath}" "${stub}" ${command} %*\r\n`
        : `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(stub)} ${command} "$@"\n`,
    );
    chmodSync(shim, 0o755);
  }
  for (const file of [
    "scripts/check-deploy.mjs",
    "scripts/lib/release-project.mjs",
    "scripts/lib/active-bindings.mjs",
  ]) {
    const dest = join(dir, file);
    mkdirSync(resolve(dest, ".."), { recursive: true });
    cpSync(resolve(file), dest);
  }
  const cfPackage = join(dir, "node_modules/cf");
  mkdirSync(join(cfPackage, "bin"), { recursive: true });
  writeFileSync(join(cfPackage, "package.json"), '{"name":"cf"}');
  writeFileSync(join(cfPackage, "bin/cf"), `process.argv.splice(2, 0, "cf"); require(${JSON.stringify(stub)});`);
  const result = spawnSync(pkg.scripts[script] + args, {
    cwd: dir,
    shell: true,
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env, PATH: dir + delimiter + process.env.PATH },
  });
  if (existsSync(join(dir, "upload-project")))
    expect(existsSync(readFileSync(join(dir, "upload-project"), "utf8"))).toBe(false);
  return {
    ...result,
    calls: readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[]),
  };
}

describe("deployment release gate", () => {
  it("pins the same exact Node release for CI and hosted builds", () => {
    const pin = readFileSync(new URL("../../.node-version", import.meta.url), "utf8").trim();
    expect(pin).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it.each(checks)("a failed %s blocks publication and all later steps", (failure) => {
    const result = deploy("deploy", failure);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(37);
    expect(result.calls).toEqual(
      checks.slice(0, checks.indexOf(failure) + 1).map((step) => ["pnpm", ...step.split(" ")]),
    );
  });

  it("publishes the checked artifact", () => {
    const result = deploy("deploy");
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toEqual([
      ...checks.map((step) => ["pnpm", ...step.split(" ")]),
      search("production"),
      ["cf", "deploy", "--mode", "production", "--prebuilt"],
    ]);
  });

  it("stops before upload when the build would drop a plaintext setting of the active deployment", () => {
    const account = {
      scripts: ["sm-app"],
      versions: {
        v1: [
          { name: "APP_ENVIRONMENT", type: "plain_text" },
          { name: "APP_STORE_ID", type: "plain_text" },
          { name: "SM_CONNECTION", type: "secret_text" },
        ],
      },
    };
    const stopped = deploy("deploy", "", "", account);
    expect(stopped.status).toBe(1);
    expect(stopped.stderr).toContain("plaintext settings this build would remove: APP_STORE_ID.");
    expect(stopped.calls.map((call) => call.slice(0, 4).join(" "))).toEqual([
      ...checks.map((step) => `pnpm ${step}`),
      "cf workers scripts search",
      "cf workers deployments list",
      "cf workers versions get",
    ]);
    // Declared in the build, the setting survives and the deploy proceeds.
    account.versions.v1.splice(1, 1);
    const passed = deploy("deploy", "", "", account);
    expect(passed.status, passed.stderr).toBe(0);
    expect(passed.calls.at(-1)).toEqual(["cf", "deploy", "--mode", "production", "--prebuilt"]);
  });

  it("stops before upload when it cannot read the active deployment", () => {
    const result = deploy("deploy", "", "", { scripts: ["sm-app"], unreachable: true });
    expect(result.status).not.toBe(0);
    expect(result.calls.map((call) => call.slice(0, 4).join(" "))).toEqual([
      ...checks.map((step) => `pnpm ${step}`),
      "cf workers scripts search",
    ]);
  });

  it("publishes the preview base in its own mode and forwards dry runs", () => {
    const result = deploy("deploy:preview-base", "", " --dry-run");
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls.at(-1)).toEqual(["cf", "deploy", "--mode", "preview", "--prebuilt", "--dry-run"]);
  });

  it("uses the same gate for branch previews", () => {
    const failed = deploy("deploy:preview", "test:browser");
    expect(failed.status, failed.stderr).toBe(37);
    expect(failed.calls).toEqual([
      ["pnpm", "check"],
      ["pnpm", "test:secrets", "--preview"],
      ["pnpm", "test:browser"],
    ]);
    const passed = deploy("deploy:preview");
    expect(passed.status, passed.stderr).toBe(0);
    expect(passed.calls).toEqual([
      ...checks.map((step) => ["pnpm", step, ...(step === "test:secrets" ? ["--preview"] : [])]),
      ["cf", "previews", "deploy", "--mode", "preview", "--prebuilt"],
    ]);
  });
});
