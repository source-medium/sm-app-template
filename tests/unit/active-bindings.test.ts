/**
 * cf cannot keep dashboard plaintext settings across a deploy, so the deploy compares the
 * active deployment with the build first. The Cloudflare reads go through an injected cf
 * runner; nothing here contacts Cloudflare.
 */
import { describe, expect, it } from "vitest";
import { activeBindingProblems, activeBindings, bindingConflicts } from "../../scripts/lib/active-bindings.mjs";

const declared = {
  ASSETS: { type: "assets" },
  APP_ENVIRONMENT: { type: "text", value: "production" },
};

/** A fake cf over an account's Workers, deployments and versions; records each call. */
function fakeCf(account: {
  scripts: string[];
  deployments?: { versions: { version_id: string; percentage: number }[] }[];
  versions?: Record<string, { name: string; type: string; text?: string }[]>;
}) {
  const calls: string[][] = [];
  const cf = (args: string[]) => {
    calls.push(args);
    const [, group, operation] = args;
    if (group === "scripts" && operation === "search") {
      const option = (name: string) => args[args.indexOf(name) + 1] ?? "";
      const [perPage, page] = [Number(option("--per-page")), Number(option("--page"))];
      return account.scripts
        .filter((name) => name.includes(option("--name")))
        .sort()
        .slice((page - 1) * perPage, page * perPage)
        .map((script_name) => ({ id: script_name, script_name }));
    }
    if (group === "deployments" && operation === "list") return { deployments: account.deployments ?? [] };
    if (group === "versions" && operation === "get")
      return { id: args[3], bindings: account.versions?.[args[3] ?? ""] };
    throw new Error(`unexpected cf ${args.join(" ")}`);
  };
  return { cf, calls };
}

const deployed = (bindings: { name: string; type: string; text?: string }[]) =>
  fakeCf({
    scripts: ["sm-app", "sm-app-preview"],
    deployments: [
      { versions: [{ version_id: "v2", percentage: 100 }] },
      { versions: [{ version_id: "v1", percentage: 100 }] },
    ],
    versions: { v2: bindings, v1: [{ name: "OLD", type: "plain_text", text: "x" }] },
  });

describe("active deployment settings", () => {
  it("a new Worker has nothing to keep, so its first deploy passes", () => {
    const { cf, calls } = fakeCf({ scripts: ["sm-app-preview", "other-sm-app"] });
    expect(activeBindings("sm-app", cf)).toBeNull();
    expect(activeBindingProblems("sm-app", declared, (worker) => activeBindings(worker, cf))).toEqual([]);
    expect(calls.map((args) => args.slice(0, 3).join(" "))).toEqual([
      "workers scripts search",
      "workers scripts search",
    ]);
  });

  it("finds the Worker past a full page of partial name matches", () => {
    const scripts = [
      "sm-app",
      ...Array.from({ length: 150 }, (_, index) => `a-sm-app-${String(index).padStart(3, "0")}`),
    ];
    const { cf } = fakeCf({
      scripts,
      deployments: [{ versions: [{ version_id: "v1", percentage: 100 }] }],
      versions: { v1: [] },
    });
    expect(activeBindings("sm-app", cf)).toEqual([]);
  });

  it("a Worker without a deployment has nothing to keep", () => {
    const { cf } = fakeCf({ scripts: ["sm-app"] });
    expect(activeBindings("sm-app", cf)).toBeNull();
  });

  it("reads only the latest deployment, across every version it serves", () => {
    const { cf } = fakeCf({
      scripts: ["sm-app"],
      deployments: [
        {
          versions: [
            { version_id: "new", percentage: 10 },
            { version_id: "old", percentage: 90 },
          ],
        },
      ],
      versions: {
        new: [{ name: "APP_ENVIRONMENT", type: "plain_text", text: "production" }],
        old: [{ name: "APP_STORE_ID", type: "plain_text", text: "store_a" }],
      },
    });
    expect(activeBindings("sm-app", cf)?.map((binding) => binding.name)).toEqual(["APP_ENVIRONMENT", "APP_STORE_ID"]);
  });

  it("names dashboard plaintext settings the build would remove, and keeps secrets out of it", () => {
    const { cf } = deployed([
      { name: "APP_ENVIRONMENT", type: "plain_text", text: "production" },
      { name: "APP_STORE_ID", type: "plain_text", text: "store_a" },
      { name: "CF_ACCESS_AUD", type: "json" },
      { name: "SM_CONNECTION", type: "secret_text" },
      { name: "ASSETS", type: "assets" },
    ]);
    const problems = activeBindingProblems("sm-app", declared, (worker) => activeBindings(worker, cf));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      "sm-app has plaintext settings this build would remove: APP_STORE_ID, CF_ACCESS_AUD.",
    );
    expect(problems[0]).toContain("worker-settings.json");
    expect(problems[0]).not.toContain("SM_CONNECTION");
  });

  it("refuses a plaintext declaration that would replace an encrypted secret", () => {
    const { cf } = deployed([{ name: "APP_BASIC_AUTH", type: "secret_text" }]);
    const problems = activeBindingProblems("sm-app", { ...declared, APP_BASIC_AUTH: { type: "text" } }, (worker) =>
      activeBindings(worker, cf),
    );
    expect(problems).toEqual([expect.stringContaining("would replace encrypted secrets on sm-app: APP_BASIC_AUTH.")]);
  });

  it("passes when the build declares every active plaintext setting", () => {
    expect(
      bindingConflicts(
        [
          { name: "APP_ENVIRONMENT", type: "plain_text" },
          { name: "APP_STORE_ID", type: "plain_text" },
          { name: "SM_CONNECTION", type: "secret_text" },
        ],
        { ...declared, APP_STORE_ID: { type: "text" } },
      ),
    ).toEqual({ removed: [], overwritten: [] });
  });
});
