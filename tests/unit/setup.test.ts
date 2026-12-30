import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  credentialInstructions,
  EMPTY_PLAN,
  liveIntentGaps,
  requireProductionLive,
  SetupPlan,
  sourcePushStatus,
} from "../../scripts/lib/setup";
import { parseConfig } from "@/lib/config/env.server";

describe("owner setup", () => {
  it.each([
    '{ "name": "customer-app", "preview": {"vars": {"APP_REQUIRE_LIVE": "true"}} }',
    '{ "name": "customer-app", "vars": {"APP_ENVIRONMENT":"production", "APP_REQUIRE_LIVE":"false", "EXISTING": "keep"} }',
  ])("writes live intent without touching unrelated config or previews", (source) => {
    const changed = requireProductionLive(source);
    const parsed = JSON.parse(changed);
    const expected = JSON.parse(source);
    expect(parsed).toEqual({ ...expected, vars: { ...expected.vars, APP_REQUIRE_LIVE: "true" } });
    expect(requireProductionLive(changed)).toBe(changed);
    expect(parseConfig(parsed.vars)).toMatchObject({ status: "error" });
  });
  it("requires a sign-in choice and root APP_REQUIRE_LIVE=true for live intent only", () => {
    const required = { vars: { APP_REQUIRE_LIVE: "true" } };
    expect(liveIntentGaps({ data: "sample", auth: null })).toEqual({ auth: false, requireLive: false });
    expect(liveIntentGaps({ data: "live", auth: null }, required)).toEqual({ auth: true, requireLive: false });
    expect(liveIntentGaps({ data: "live", auth: "access" }, { vars: { APP_REQUIRE_LIVE: "false" } })).toEqual({
      auth: false,
      requireLive: true,
    });
    expect(liveIntentGaps({ data: "live", auth: "basic" }, required)).toEqual({ auth: false, requireLive: false });
  });
  it.each(["https://user:secret@example.com", "https://example.com?token=private", "http://example.com"])(
    "rejects credential-bearing or unprotected targets: %s",
    (url) => {
      expect(SetupPlan.safeParse({ ...EMPTY_PLAN, production: { url, buildURL: null } }).success).toBe(false);
      expect(SetupPlan.safeParse({ ...EMPTY_PLAN, production: { url: null, buildURL: url } }).success).toBe(false);
    },
  );
  it("gives auth-specific private destinations and preserves local Development sign-in", () => {
    const access = credentialInstructions("access", "production", "customer-app").join("\n");
    expect(access).toContain("customer-app → Settings → Variables and Secrets (Production app)");
    expect(access).toContain("Remove APP_BASIC_AUTH");
    expect(access).not.toContain("Enter SM_CONNECTION and APP_BASIC_AUTH");
    expect(credentialInstructions("basic", "preview", "customer-app").join("\n")).toContain(
      "customer-app-preview → Settings → Previews Base (Development app)",
    );
    expect(credentialInstructions("access", "local", "customer-app").join("\n")).toContain(
      "Enter SM_CONNECTION and APP_BASIC_AUTH",
    );
    expect(credentialInstructions(null, "production", "customer-app").join("\n")).toContain("Choose --auth");
  });

  it("asks an app that reads without a key only for its viewer sign-in, and only in production", () => {
    const access = credentialInstructions("access", "production", "customer-app", true).join("\n");
    expect(access).toContain("needs no SM_CONNECTION");
    expect(access).toContain("CF_ACCESS_AUD");
    expect(access).not.toContain("issued block");
    const basic = credentialInstructions("basic", "production", "customer-app", true).join("\n");
    expect(basic).toContain("Make up APP_BASIC_AUTH yourself");
    expect(basic).not.toContain("issued block");
    // Google accepts only the production Worker, so these two still use a key.
    for (const target of ["preview", "local"] as const)
      expect(credentialInstructions("basic", target, "customer-app", true)).toEqual(
        credentialInstructions("basic", target, "customer-app"),
      );
  });
});

describe("source push status", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();

  /** The Artifacts layout (docs/cloud.md): origin is the template, cloudflare is the customer's repository. */
  function artifactsCheckout() {
    const dir = mkdtempSync(join(tmpdir(), "setup-push-"));
    dirs.push(dir);
    for (const bare of ["template.git", "customer.git"]) git(dir, "init", "-q", "--bare", "-b", "main", bare);
    const work = join(dir, "work");
    git(dir, "init", "-q", "-b", "main", work);
    git(work, "commit", "-q", "--allow-empty", "-m", "template");
    git(work, "remote", "add", "origin", join(dir, "template.git"));
    git(work, "push", "-q", "origin", "main");
    git(work, "remote", "add", "cloudflare", join(dir, "customer.git"));
    return { work, status: () => sourcePushStatus((args) => git(work, ...args)) };
  }

  it("reads the branch's upstream remote, not origin", () => {
    const { work, status } = artifactsCheckout();
    // The template's origin has HEAD; the customer's tracked branch does not exist yet.
    git(work, "config", "branch.main.remote", "cloudflare");
    git(work, "config", "branch.main.merge", "refs/heads/main");
    expect(git(work, "ls-remote", "origin", "refs/heads/main").split(/\s/)[0]).toBe(git(work, "rev-parse", "HEAD"));
    expect(status().line).toMatch(/^Source: [0-9a-f]{12} not confirmed on cloudflare\/main\.$/);
    git(work, "push", "-q", "cloudflare", "main");
    expect(status()).toEqual({
      head: git(work, "rev-parse", "HEAD"),
      line: expect.stringMatching(/ pushed to cloudflare\/main\.$/),
    });
  });

  it("is unknown, never unpushed, without an upstream or a branch", () => {
    const { work, status } = artifactsCheckout();
    expect(status().line).toContain("tracks no remote branch, so push status is unknown");
    git(work, "checkout", "-q", "--detach");
    expect(status().line).toContain("detached HEAD, so push status is unknown");
  });

  it("is unavailable outside a repository", () => {
    expect(
      sourcePushStatus(() => {
        throw new Error("not a git repository");
      }),
    ).toEqual({ head: null, line: "Source: remote push status unavailable." });
  });
});
