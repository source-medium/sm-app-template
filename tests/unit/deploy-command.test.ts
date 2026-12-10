import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import pkg from "../../package.json";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const checks = ["check", "test:secrets", "test:browser", "smoke:worker"];

// Execute the actual package scripts. Replace only subprocess boundaries so
// failures cannot contact Cloudflare and do not run five real builds per test.
function deploy(script: "deploy" | "deploy:preview" | "deploy:preview-base", failure = "", args = "") {
  const dir = mkdtempSync(join(tmpdir(), "sm-deploy-command-"));
  directories.push(dir);
  const log = join(dir, "calls.jsonl");
  writeFileSync(log, "");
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
    }
    if (command === 'pnpm' && args[0] === 'smoke:worker') {
      fs.writeFileSync(path.join(process.cwd(), 'checked'), 'concurrent build');
      if (fs.readFileSync(path.join(project, 'checked'), 'utf8') !== 'verified') process.exit(90);
    }
    if (command === 'cf') {
      if (fs.readFileSync('checked', 'utf8') !== 'verified') process.exit(91);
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
  for (const file of ["scripts/check-deploy.mjs", "scripts/lib/release-project.mjs"]) {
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
      ["cf", "deploy", "--mode", "production", "--prebuilt"],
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
