// cf has no keep_vars: a deploy replaces every plaintext binding with the build's own
// and keeps only encrypted secrets. Before a deploy replaces the active version, compare
// it with the build, so a setting entered in the dashboard (APP_STORE_ID, the Access
// pair) cannot disappear silently, and no plaintext declaration replaces a secret.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const PLAINTEXT = new Set(["plain_text", "json"]);
const DECLARED_PLAINTEXT = new Set(["text", "json"]);
const PAGE = 100;
export const cfBin = join(dirname(createRequire(import.meta.url).resolve("cf/package.json")), "bin", "cf");

/**
 * What deploying `declared` (the build's worker.config.json `env`) over `active` (the
 * active deployment's bindings) would lose: plaintext settings the build does not
 * declare, and encrypted secrets a plaintext declaration would replace.
 */
export function bindingConflicts(active, declared) {
  const removed = active.filter((b) => PLAINTEXT.has(b.type) && !Object.hasOwn(declared, b.name)).map((b) => b.name);
  const overwritten = active
    .filter((b) => b.type === "secret_text" && DECLARED_PLAINTEXT.has(declared[b.name]?.type))
    .map((b) => b.name);
  return { removed: [...new Set(removed)].sort(), overwritten: [...new Set(overwritten)].sort() };
}

/**
 * The bindings of every version the Worker's active deployment serves, or null when
 * there is none to replace (a new Worker, or one with no deployment yet). `cf` runs a
 * cf command and returns its JSON result.
 */
export function activeBindings(worker, cf) {
  for (let page = 1; ; page++) {
    const search = ["--name", worker, "--order-by", "name", "--per-page", String(PAGE), "--page", String(page)];
    const found = cf(["workers", "scripts", "search", ...search]);
    if (found.some((script) => script.script_name === worker)) break;
    if (found.length < PAGE) return null;
  }
  const [deployment] = cf(["workers", "deployments", "list", "--worker", worker]).deployments ?? [];
  if (!deployment) return null;
  return deployment.versions.flatMap(
    ({ version_id }) => cf(["workers", "versions", "get", version_id, "--worker", worker]).bindings ?? [],
  );
}

/** Runs cf from `cwd` in `mode`, with the credentials and account `cf deploy` uses there. */
export function cfJson(cwd, mode) {
  return (args) => {
    // stdin and stderr stay the terminal's, so cf can still ask which account to use.
    const result = spawnSync(process.execPath, [cfBin, ...args, "--mode", mode], {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["inherit", "pipe", "inherit"],
    });
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`cf ${args.slice(0, 3).join(" ")} failed (exit ${result.status ?? result.signal}); see above.`);
    return JSON.parse(result.stdout);
  };
}

/** Problems that stop the deploy, each a sentence naming the settings and the fix. */
export function activeBindingProblems(worker, declared, read) {
  const active = read(worker);
  if (!active) return [];
  const { removed, overwritten } = bindingConflicts(active, declared);
  const problems = [];
  if (removed.length > 0)
    problems.push(
      `The active deployment of ${worker} has plaintext settings this build would remove: ${removed.join(", ")}. ` +
        "Declare each one you keep in worker-settings.json (vars for production, preview.vars for previews), " +
        "make a credential an encrypted secret, or delete an obsolete one in Cloudflare (docs/connect.md#keep-runtime-settings).",
    );
  if (overwritten.length > 0)
    problems.push(
      `This build declares plaintext settings that would replace encrypted secrets on ${worker}: ${overwritten.join(", ")}. ` +
        "Remove them from worker-settings.json, or delete the secret in Cloudflare first (docs/connect.md#keep-runtime-settings).",
    );
  return problems;
}
