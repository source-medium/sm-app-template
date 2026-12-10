/**
 * Copies made before the cf CLI configured their Worker in wrangler.jsonc, which nothing
 * reads any more: cloudflare.config.ts and worker-settings.json replace it. `pnpm check`
 * carries the Worker name and runtime variables into worker-settings.json and names every
 * other setting the copy changed, which needs a hand-made home (docs/managed.md).
 * Owner tooling only. This file never enters the reporting app's runtime.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { readWorkerConfig } from "./setup";

export const WRANGLER_UPGRADE_DOC = "docs/managed.md#upgrading-from-wranglerjsonc";

/**
 * Every value the template's wrangler.jsonc shipped for a setting cloudflare.config.ts now
 * owns. A copy that still has one of these changed nothing there.
 */
const ASSETS = { directory: ".open-next/assets", binding: "ASSETS" };
const TEMPLATE_VALUES: Record<string, unknown[]> = {
  $schema: ["node_modules/wrangler/config-schema.json"],
  main: ["worker.ts", ".open-next/worker.js"],
  compatibility_date: ["2026-06-30"],
  compatibility_flags: [["nodejs_compat"]],
  assets: [
    ASSETS,
    { ...ASSETS, run_worker_first: ["/*", "!/_next/static/*"] },
    { ...ASSETS, run_worker_first: ["/*", "!/_next/static/*"], html_handling: "none", not_found_handling: "none" },
  ],
  observability: [{ logs: { enabled: true } }],
  keep_vars: [true],
  workers_dev: [true],
  preview_urls: [false],
  "env.preview.workers_dev": [false],
  "env.preview.preview_urls": [true],
};

type Vars = Record<string, string>;
type Settings = { name: string; vars?: Vars; preview?: { vars?: Vars } };

/**
 * Carries a present wrangler.jsonc into worker-settings.json and returns what the person
 * must do next; empty when there is no wrangler.jsonc. With nothing left to move by hand,
 * wrangler.jsonc is deleted.
 */
export async function migrateWranglerConfig(root: string): Promise<string[]> {
  const source = join(root, "wrangler.jsonc");
  if (!existsSync(source)) return [];
  const { parseConfigFileTextToJson } = (await import("typescript")).default;
  // The name only labels diagnostics. TypeScript asserts it is already normalized when it
  // files one, which a Windows path (backslashes) fails, so it gets the bare file name.
  const { config, error } = parseConfigFileTextToJson("wrangler.jsonc", readFileSync(source, "utf8"));
  if (error || typeof config !== "object" || config === null || Array.isArray(config))
    return [
      `wrangler.jsonc does not parse, so its settings cannot be carried; move them by hand (${WRANGLER_UPGRADE_DOC}).`,
    ];

  const target = join(root, "worker-settings.json");
  const settings = readWorkerConfig(readFileSync(target, "utf8")) as Settings;
  const leftovers: string[] = [];
  const carryVars = (vars: unknown, path: string, into: Vars = {}): Vars => {
    for (const [key, value] of Object.entries(isRecord(vars) ? vars : {})) {
      if (typeof value === "string") into[key] = value;
      else leftovers.push(`${path}.${key}`);
    }
    if (vars !== undefined && !isRecord(vars)) leftovers.push(path);
    return into;
  };

  const { name, vars, env, ...rest } = config as Record<string, unknown>;
  if (name !== undefined) {
    if (typeof name === "string" && /^[a-z0-9][a-z0-9-]*$/.test(name)) settings.name = name;
    else leftovers.push("name");
  }
  settings.vars = carryVars(vars, "vars", settings.vars);
  for (const [key, value] of Object.entries(rest)) if (!shipped(key, value)) leftovers.push(key);

  for (const [environment, body] of Object.entries(isRecord(env) ? env : {})) {
    if (environment !== "preview" || !isRecord(body)) {
      leftovers.push(`env.${environment}`);
      continue;
    }
    const { vars: previewVars, previews, ...previewRest } = body;
    settings.preview = {
      ...settings.preview,
      vars: carryVars(previewVars, "env.preview.vars", settings.preview?.vars),
    };
    // Previews of the preview Worker repeat its vars; cloudflare.config.ts gives them preview.vars.
    if (
      previews !== undefined &&
      !isDeepStrictEqual(previews, {}) &&
      !isDeepStrictEqual(previews, { vars: previewVars })
    )
      leftovers.push("env.preview.previews");
    for (const [key, value] of Object.entries(previewRest))
      if (!shipped(`env.preview.${key}`, value)) leftovers.push(`env.preview.${key}`);
  }
  if (env !== undefined && !isRecord(env)) leftovers.push("env");

  const { format, resolveConfig } = await import("prettier");
  writeFileSync(target, await format(JSON.stringify(settings), { ...(await resolveConfig(target)), filepath: target }));
  if (leftovers.length > 0)
    return [
      `wrangler.jsonc is no longer read. Its Worker name and variables are now in worker-settings.json; move ${leftovers.join(", ")} by hand (${WRANGLER_UPGRADE_DOC}), then delete wrangler.jsonc.`,
    ];
  rmSync(source);
  return [
    "wrangler.jsonc is no longer read. Its Worker name and variables are now in worker-settings.json and wrangler.jsonc is deleted; review and commit both changes.",
  ];
}

function shipped(key: string, value: unknown): boolean {
  return (TEMPLATE_VALUES[key] ?? []).some((known) => isDeepStrictEqual(known, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
