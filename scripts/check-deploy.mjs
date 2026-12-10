/** One artifact, every release check, and stage durations. Never skip a stage on a cache hit. */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { releaseProject } from "./lib/release-project.mjs";
import { mkdirSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const publish = args[0] === "--publish";
if (publish) args.shift();
const target = args[0]?.startsWith("--preview") ? args.shift() : undefined;
if ((target && !["--preview", "--preview-base"].includes(target)) || (!publish && args.length)) {
  throw new Error("Expected --preview or --preview-base.");
}
const buildArgs = target ? [target] : [];
const release = publish ? releaseProject(process.cwd()) : undefined;
const env = { ...process.env, SM_RELEASE_PROJECT: release?.project ?? "" };
const stages = ["check", "test:secrets", "test:browser", "smoke:worker"];
const started = Date.now();
const results = [];
try {
  for (const stage of stages) {
    const stageStarted = Date.now();
    console.log(`\nRelease stage: ${stage}`);
    const result = spawnSync("pnpm", [stage, ...(stage === "test:secrets" ? buildArgs : [])], {
      env,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    const seconds = Number(((Date.now() - stageStarted) / 1000).toFixed(1));
    const status = result.status ?? 1;
    results.push({ stage, seconds, status });
    console.log(`Release stage ${stage}: ${status === 0 ? "passed" : "failed"} (${seconds}s)`);
    if (status !== 0) {
      process.exitCode = status;
      break;
    }
  }
  mkdirSync(".sm", { recursive: true });
  writeFileSync(
    ".sm/release-timings.json",
    JSON.stringify({ seconds: (Date.now() - started) / 1000, stages: results }, null, 2) + "\n",
  );
  console.log("Release durations: .sm/release-timings.json. These timings do not replace hosted verification.");
  if (release && !process.exitCode) {
    const mode = target ? "preview" : "production";
    const command = target === "--preview" ? ["previews", "deploy"] : ["deploy"];
    const result = spawnSync(
      process.execPath,
      [
        join(dirname(createRequire(import.meta.url).resolve("cf/package.json")), "bin", "cf"),
        ...command,
        "--mode",
        mode,
        "--prebuilt",
        ...args,
      ],
      { cwd: release.project, stdio: "inherit" },
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
} finally {
  release?.dispose();
}
