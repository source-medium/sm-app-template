/** Build the Cloudflare artifact once, then scan the bytes that cf will upload. */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { buildFiles, configuredSecretValues, root, workerProject } from "./lib/environment";

const preview = process.argv.includes("--preview");
const previewWorker = preview || process.argv.includes("--preview-base");
const cf = join(dirname(createRequire(import.meta.url).resolve("cf/package.json")), "bin", "cf");
const env = { ...process.env };
if (preview) env.CLOUDFLARE_PREVIEW_BUILD = "true";
else delete env.CLOUDFLARE_PREVIEW_BUILD;
// Identify the snapshot by its own bytes against the source checkout's index.
// Source archives keep their host-supplied build identity.
if (workerProject !== root) {
  const git = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: root, encoding: "utf8" });
  if (git.status === 0)
    Object.assign(env, { GIT_DIR: git.stdout.trim(), GIT_WORK_TREE: workerProject, GIT_OPTIONAL_LOCKS: "0" });
}
const build = spawnSync(process.execPath, [cf, "build", "--mode", previewWorker ? "preview" : "production"], {
  cwd: workerProject,
  env,
  stdio: "inherit",
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);
const output = join(workerProject, ".cloudflare/output/v1");
if (!existsSync(join(output, "workers/default/worker.config.json")))
  throw new Error("Missing default Worker artifact.");

// Verify local files AND injected agent environment secrets against the Worker output.
const secrets = configuredSecretValues();
const leaks =
  secrets.length > 0
    ? buildFiles(output).filter((path) => {
        const text = readFileSync(path, "latin1");
        return secrets.some((secret) => text.includes(secret));
      })
    : [];
if (leaks.length > 0) {
  console.error(
    `A configured secret appears in the Worker build (${leaks.map((path) => path.slice(workerProject.length + 1)).join(", ")}); do not deploy this build. Report it as a template bug.`,
  );
  process.exit(1);
}
console.log("Worker built without local env values; configuration comes only from runtime variables.");
