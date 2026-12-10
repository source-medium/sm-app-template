// cf writes Build Output relative to its project root. Give each publication a
// private root from build through upload, even if a developer builds alongside it.
import { cpSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function releaseProject(source) {
  const project = mkdtempSync(join(tmpdir(), "sm-release-"));
  const dispose = () => rmSync(project, { recursive: true, force: true });
  try {
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      if (
        [
          ".cloudflare",
          ".vinext",
          ".next",
          "dist",
          ".open-next",
          ".wrangler",
          ".git",
          ".sm",
          ".agent-tools",
          ".pnpm-store",
          "playwright-report",
          "test-results",
          "coverage",
        ].includes(entry.name)
      )
        continue;
      const from = join(source, entry.name);
      const to = join(project, entry.name);
      if (entry.name === "node_modules") symlinkSync(from, to, "junction");
      else
        cpSync(from, to, {
          recursive: true,
          verbatimSymlinks: true,
          filter: (path) => path !== join(source, ".claude", "worktrees"),
        });
    }
    return { project, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
