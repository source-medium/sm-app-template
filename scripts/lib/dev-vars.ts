import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/**
 * KEY=value lines in dotenv style (Node's `parseEnv`): optional export prefix
 * and quotes, inline comments, no interpolation. A leading byte-order mark, as
 * some Windows editors write, is dropped as dotenv and cf drop it.
 */
export function parseDotenv(text: string): Record<string, string> {
  return { ...parseEnv(text.replace(/^\uFEFF/, "")) } as Record<string, string>;
}

/**
 * The runtime values a local Worker preview serves: its development-mode or default `.dev.vars`, as
 * `cf dev` reads it, never `.env.local`. Null when the file is absent.
 */
export function readDevVars(directory: string): Record<string, string> | null {
  const path = [".dev.vars.development", ".dev.vars"]
    .map((name) => join(directory, name))
    .find((file) => existsSync(file));
  return path ? parseDotenv(readFileSync(path, "utf8")) : null;
}
