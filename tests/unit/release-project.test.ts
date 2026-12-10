import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { releaseProject } from "../../scripts/lib/release-project.mjs";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("releaseProject", () => {
  it("copies source files, symlinks node_modules, and skips build and legacy directories", () => {
    const source = mkdtempSync(join(tmpdir(), "sm-release-source-"));
    directories.push(source);

    writeFileSync(join(source, "package.json"), '{"name":"fixture"}\n');
    mkdirSync(join(source, "node_modules/pkg"), { recursive: true });
    writeFileSync(join(source, "node_modules/pkg/index.js"), "export {};\n");
    mkdirSync(join(source, ".claude/worktrees/other"), { recursive: true });
    writeFileSync(join(source, ".claude/settings.json"), "{}\n");
    writeFileSync(join(source, ".claude/worktrees/other/file.txt"), "skip\n");

    const skipped = [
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
    ];
    for (const dir of skipped) {
      mkdirSync(join(source, dir), { recursive: true });
      writeFileSync(join(source, dir, "stale.txt"), "stale\n");
    }

    const release = releaseProject(source);
    try {
      expect(readFileSync(join(release.project, "package.json"), "utf8")).toBe('{"name":"fixture"}\n');
      expect(lstatSync(join(release.project, "node_modules")).isSymbolicLink()).toBe(true);
      expect(existsSync(join(release.project, ".claude/settings.json"))).toBe(true);
      expect(existsSync(join(release.project, ".claude/worktrees"))).toBe(false);
      for (const dir of skipped) {
        expect(existsSync(join(release.project, dir)), `${dir} should be skipped`).toBe(false);
      }
    } finally {
      release.dispose();
    }
    expect(existsSync(release.project)).toBe(false);
  });
});
