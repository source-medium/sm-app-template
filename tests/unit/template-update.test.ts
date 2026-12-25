import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { updateFromTemplate } from "../../scripts/lib/template-update";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** File contents by path; null deletes the file. */
type Files = Record<string, string | null>;

const FIRST: Files = {
  ".gitignore": "node_modules\n",
  "package.json": '{ "name": "app" }\n',
  "README.md": "# App\n\nFirst line.\nSecond line.\nThird line.\n",
  "src/page.ts": "export const title = 'Overview';\n",
  "src/query.ts": "select 1\n",
  "docs/old.md": "Old guide.\n",
};

const short = (sha: string) => sha.slice(0, 7);

/**
 * A local template repository and a customer copy, both real git in a temp
 * directory. Git reads only this sandbox's empty configuration, so no global
 * hook, signing or line-ending setting changes the result, and nothing touches the network.
 */
function workspace() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sm-template-update-")));
  directories.push(dir);
  const gitconfig = join(dir, "gitconfig");
  writeFileSync(gitconfig, "");
  const template = join(dir, "template");
  const customer = join(dir, "customer");
  // Child processes skip undefined variables, so an inherited GIT_DIR or SM_TEMPLATE_BASE never applies.
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env))
    if (name.startsWith("GIT_") || name.startsWith("SM_TEMPLATE_")) env[name] = undefined;
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    SM_TEMPLATE_URL: template,
  });
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (repo: string, files: Files) => {
    for (const [path, content] of Object.entries(files)) {
      const file = join(repo, path);
      if (content === null) rmSync(file, { force: true });
      else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
      }
    }
  };
  const commit = (repo: string, files: Files, message: string) => {
    write(repo, files);
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", message);
    return git(repo, "rev-parse", "HEAD");
  };
  git(dir, "init", "-q", "-b", "main", template);
  const first = commit(template, FIRST, "feat: first template version");

  return {
    dir,
    template,
    customer,
    first,
    git,
    write,
    commit,
    /** GitHub's "Use this template": a new root commit holding the template's files, with no shared history. */
    useTemplate(files: Files = FIRST) {
      git(dir, "init", "-q", "-b", "main", customer);
      commit(customer, files, "Initial commit");
    },
    update(settings: Record<string, string> = {}) {
      const lines: string[] = [];
      const output = { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) };
      const status = updateFromTemplate(customer, { ...env, ...settings }, output);
      return { status, output: lines.join("\n") };
    },
    read: (path: string) => readFileSync(join(customer, path), "utf8"),
    exists: (path: string) => existsSync(join(customer, path)),
    head: () => git(customer, "rev-parse", "HEAD"),
    message: () => git(customer, "log", "-1", "--format=%B"),
    status: () => git(customer, "status", "--porcelain"),
  };
}

describe("pnpm template:update", () => {
  it("reports a copy that already matches the template", () => {
    const w = workspace();
    w.useTemplate();
    expect(w.git(w.customer, "rev-parse", "HEAD^{tree}")).toBe(w.git(w.template, "rev-parse", "HEAD^{tree}"));
    const before = w.head();

    const result = w.update();
    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain(`Already up to date with the template (${short(w.first)}).`);
    expect(w.head()).toBe(before);
  });

  it("brings in the template's changes as one commit and keeps the copy's own", () => {
    const w = workspace();
    w.useTemplate();
    w.commit(
      w.customer,
      {
        "README.md": "# My app\n\nFirst line.\nSecond line.\nThird line.\n",
        "src/mine.ts": "export const mine = 1;\n",
      },
      "feat: my changes",
    );
    const next = w.commit(
      w.template,
      {
        "README.md": "# App\n\nFirst line.\nSecond line.\nThird line, improved.\n",
        "src/query.ts": "select 2\n",
        "src/new.ts": "export const added = true;\n",
        "docs/old.md": null,
      },
      "feat: template improvements",
    );
    // Ignored files are not changes, so they do not block the update.
    w.write(w.customer, { "node_modules/cache.txt": "installed\n" });

    const result = w.update();
    expect(result.status, result.output).toBe(0);
    expect(w.message()).toBe(
      `chore: update from the template (${short(w.first)}..${short(next)})\n\nTemplate-Commit: ${next}`,
    );
    expect(w.read("README.md")).toBe("# My app\n\nFirst line.\nSecond line.\nThird line, improved.\n");
    expect(w.read("src/query.ts")).toBe("select 2\n");
    expect(w.read("src/new.ts")).toBe("export const added = true;\n");
    expect(w.read("src/mine.ts")).toBe("export const mine = 1;\n");
    expect(w.exists("docs/old.md")).toBe(false);
    expect(w.status()).toBe("");
    expect(result.output).toContain("4 files changed");
    expect(result.output).toContain("added src/new.ts");
    expect(result.output).toContain("deleted docs/old.md");
    expect(result.output).toContain("Next: pnpm check");
  });

  it("starts the next update from the template commit the last one recorded", () => {
    const w = workspace();
    w.useTemplate();
    const second = w.commit(w.template, { "src/query.ts": "select 2\n" }, "feat: second");
    expect(w.update().status).toBe(0);
    const third = w.commit(
      w.template,
      { "src/query.ts": "select 3\n", "package.json": '{ "name": "app", "private": true }\n' },
      "feat: third",
    );

    // From the first version, select 1 -> 3 would conflict with the copy's select 2.
    const result = w.update();
    expect(result.status, result.output).toBe(0);
    expect(w.message()).toBe(
      `chore: update from the template (${short(second)}..${short(third)})\n\nTemplate-Commit: ${third}`,
    );
    expect(w.read("src/query.ts")).toBe("select 3\n");
    expect(result.output).toContain("Next: pnpm install (dependencies changed), then pnpm check");
    expect(w.update().output).toContain(`Already up to date with the template (${short(third)}).`);
  });

  it("leaves conflict markers and no commit when both sides changed the same lines", () => {
    const w = workspace();
    w.useTemplate();
    w.commit(w.customer, { "src/page.ts": "export const title = 'My overview';\n" }, "feat: my title");
    const next = w.commit(
      w.template,
      { "src/page.ts": "export const title = 'Summary';\n", "src/query.ts": "select 2\n" },
      "feat: template title",
    );
    const before = w.head();

    const result = w.update();
    expect(result.status, result.output).toBe(1);
    expect(w.head()).toBe(before);
    expect(w.read("src/page.ts")).toMatch(
      /^<<<<<<< HEAD\nexport const title = 'My overview';\n=======\nexport const title = 'Summary';\n>>>>>>> /,
    );
    expect(w.read("src/query.ts")).toBe("select 2\n");
    expect(result.output).toContain("src/page.ts: you and the template both changed it");
    expect(result.output).toContain("The other 1 changed file applied cleanly and is staged.");
    const subject = `chore: update from the template (${short(w.first)}..${short(next)})`;
    expect(result.output).toContain(`git commit -m "${subject}" -m "Template-Commit: ${next}"`);

    // Finishing with the printed steps records the template version for the next update.
    w.write(w.customer, { "src/page.ts": "export const title = 'My summary';\n" });
    w.git(w.customer, "add", "src/page.ts");
    w.git(w.customer, "commit", "-q", "-m", subject, "-m", `Template-Commit: ${next}`);
    expect(w.update().output).toContain(`Already up to date with the template (${short(next)}).`);
  });

  it("follows a file the copy renamed and reports one it deleted", () => {
    const w = workspace();
    w.useTemplate();
    w.git(w.customer, "mv", "src/query.ts", "src/orders-query.ts");
    w.git(w.customer, "rm", "-q", "docs/old.md");
    w.git(w.customer, "commit", "-q", "-m", "refactor: my layout");
    w.commit(
      w.template,
      { "src/query.ts": "select 2\n", "docs/old.md": "Old guide, updated.\n" },
      "feat: template edits",
    );

    const result = w.update();
    expect(result.status, result.output).toBe(1);
    expect(w.read("src/orders-query.ts")).toBe("select 2\n");
    expect(w.exists("src/query.ts")).toBe(false);
    expect(result.output).toContain("docs/old.md: you deleted it and the template changed it");
    expect(result.output).toContain("git rm <file> deletes it");
  });

  it.each(["modified", "staged", "untracked"])("refuses to start with %s changes", (state) => {
    const w = workspace();
    w.useTemplate();
    w.commit(w.template, { "src/query.ts": "select 2\n" }, "feat: second");
    w.write(w.customer, state === "untracked" ? { "notes.txt": "draft\n" } : { "README.md": "# Edited\n" });
    if (state === "staged") w.git(w.customer, "add", "README.md");
    const before = w.head();

    const result = w.update();
    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain("Commit or stash your changes first");
    expect(result.output).toContain(state === "untracked" ? "notes.txt" : "README.md");
    expect(w.head()).toBe(before);
    expect(w.read("src/query.ts")).toBe("select 1\n");
    expect(w.exists(".git/FETCH_HEAD")).toBe(false);
  });

  it("refuses a repository whose first commit matches no template version", () => {
    const w = workspace();
    w.useTemplate({ ...FIRST, "src/extra.ts": "export {};\n" });
    w.commit(w.template, { "src/query.ts": "select 2\n" }, "feat: second");
    const before = w.head();

    const result = w.update();
    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain("matches no version of the template's main");
    expect(result.output).toContain("SM_TEMPLATE_BASE=<template commit> pnpm template:update");
    expect(w.head()).toBe(before);
    expect(w.status()).toBe("");
  });

  it("takes the base from SM_TEMPLATE_BASE when it names a template commit", () => {
    const w = workspace();
    w.useTemplate({ ...FIRST, "src/extra.ts": "export {};\n" });
    const next = w.commit(w.template, { "src/query.ts": "select 2\n" }, "feat: second");

    for (const base of ["0".repeat(40), w.head(), "HEAD~1"]) {
      const refused = w.update({ SM_TEMPLATE_BASE: base });
      expect(refused.status, refused.output).toBe(1);
      expect(refused.output).toContain(
        `SM_TEMPLATE_BASE=${base} is not a commit in the history of the template's main`,
      );
    }

    const result = w.update({ SM_TEMPLATE_BASE: w.first });
    expect(result.status, result.output).toBe(0);
    expect(w.message()).toContain(`Template-Commit: ${next}`);
    expect(w.read("src/query.ts")).toBe("select 2\n");
    expect(w.read("src/extra.ts")).toBe("export {};\n");
  });

  it("uses the shared history when the copy is a clone of the template", () => {
    const w = workspace();
    const second = w.commit(w.template, { "src/query.ts": "select 2\n" }, "feat: second");
    w.git(w.dir, "clone", "-q", w.template, w.customer);
    w.commit(w.customer, { "src/mine.ts": "export const mine = 1;\n" }, "feat: mine");
    const third = w.commit(w.template, { "src/query.ts": "select 3\n" }, "feat: third");

    const result = w.update();
    expect(result.status, result.output).toBe(0);
    expect(w.message()).toContain(`(${short(second)}..${short(third)})`);
    expect(w.read("src/query.ts")).toBe("select 3\n");
  });

  it("updates a personal draft, whose history starts at the version the team runs", () => {
    const w = workspace();
    const team = w.commit(w.template, { "src/page.ts": "export const title = 'Team';\n" }, "feat: what the team runs");
    // SourceMedium's Git holds the team's version without the history before it.
    w.git(w.dir, "clone", "-q", "--depth", "1", `file://${w.template}`, w.customer);
    expect(w.git(w.customer, "rev-parse", "--is-shallow-repository")).toBe("true");
    w.commit(w.customer, { "src/mine.ts": "export const mine = 1;\n" }, "feat: my change");
    const next = w.commit(w.template, { "src/query.ts": "select 2\n" }, "fix: newer query");

    const result = w.update();
    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain(`Updated from the template (${short(team)}..${short(next)})`);
    expect(w.read("src/query.ts")).toBe("select 2\n");
    expect(w.read("src/mine.ts")).toBe("export const mine = 1;\n");
    // Only the person's commit and the update are new to push.
    expect(w.git(w.customer, "rev-list", "--count", `${team}..HEAD`)).toBe("2");
  });

  it("still asks for the history of a shallow copy the template can't complete", () => {
    const w = workspace();
    const copy = join(w.dir, "copy");
    w.git(w.dir, "init", "-q", "-b", "main", copy);
    w.commit(copy, FIRST, "Initial commit");
    w.commit(copy, { "src/mine.ts": "export const mine = 1;\n" }, "feat: my change");
    w.git(w.dir, "clone", "-q", "--depth", "1", `file://${copy}`, w.customer);

    const result = w.update();
    expect(result.status).toBe(1);
    expect(result.output).toContain("git fetch --unshallow");
  });

  it("records the template version when the copy already has the template's changes", () => {
    const w = workspace();
    w.useTemplate();
    w.commit(w.customer, { "src/query.ts": "select 2\n" }, "fix: same as the template");
    const next = w.commit(w.template, { "src/query.ts": "select 2\n" }, "feat: second");

    const result = w.update();
    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("already had these changes");
    expect(w.message()).toContain(`Template-Commit: ${next}`);
    expect(w.git(w.customer, "diff", "HEAD~1", "HEAD")).toBe("");
    expect(w.update().output).toContain(`Already up to date with the template (${short(next)}).`);
  });
});

const note = (id: string, level: string, file: string, dependsOn: string[] = []) => ({
  id,
  level,
  files: [file],
  dependsOn,
  why: "Change the page",
  custom: "Keep the brand",
  verify: "Check the page",
});
const page = note("layout", "optional", "src/page.ts");
const fix = note("query", "required", "src/query.ts");
const index = "updates/index.json";
const state = "TEMPLATE_CHOICES.md";
function record(through: string, decisions: Record<string, string>, checkpoint?: string) {
  const choices = Object.entries(decisions).map(([id, decision]) => ({ id, decision, reason: "Keep our branding" }));
  return "# Template choices\n\n```json\n" + JSON.stringify({ through, checkpoint, choices }) + "\n```\n";
}

describe("selective template updates", () => {
  it("checks required changes at the end of a chain of moves, including when an old path is reused", () => {
    const w = workspace();
    w.useTemplate();
    const old = w.commit(w.template, { [index]: JSON.stringify([fix]), "src/query.ts": "fixed" }, "fix");
    w.commit(w.customer, { [state]: record(old, { query: "applied" }) }, "accept");
    const move = (id: string, from: string, to: string) => ({
      ...note(id, "optional", to),
      files: [from, to],
      renames: [[from, to]],
    });
    const target = w.commit(
      w.template,
      {
        [index]: JSON.stringify([
          fix,
          move("first", "src/query.ts", "middle.ts"),
          move("second", "middle.ts", "current.ts"),
        ]),
        "src/query.ts": "reused",
        "current.ts": "fixed",
      },
      "move twice",
    );
    const verify = (decision: string) => {
      w.write(w.customer, {
        "src/query.ts": "reused",
        [state]: record(target, { query: decision, first: "adapted", second: "adapted" }),
      });
      w.git(w.customer, "add", "-A");
      return w.update({ SM_TEMPLATE_TARGET: target, SM_TEMPLATE_STEP: "verify" });
    };
    expect(verify("applied").output).toContain("Files for query differ");
    w.write(w.customer, { "current.ts": "wrong" });
    expect(verify("applied").output).toContain("Files for query differ");
    expect(verify("adapted").status).toBe(0);
    w.write(w.customer, { "current.ts": "fixed" });
    expect(verify("applied").status).toBe(0);
  });

  it("carries 512 decisions across two releases and a restore without losing declines", () => {
    const w = workspace();
    w.useTemplate();
    const history = Array.from({ length: 512 }, (_, i) => note("item-" + i, "optional", "item-" + i));
    const old = w.commit(w.template, { [index]: JSON.stringify(history) }, "baseline");
    const before = w.commit(
      w.customer,
      { [state]: record(old, Object.fromEntries(history.map((n, i) => [n.id, i === 0 ? "declined" : "adapted"]))) },
      "decisions",
    );
    const next = w.commit(w.template, { [index]: JSON.stringify([...history, page]) }, "new page");
    const plan = (target: string) => w.update({ SM_TEMPLATE_TARGET: target }).output;
    const checkpoint = "v1:d" + "m".repeat(511);
    const planned = plan(next);
    expect(planned).toContain(checkpoint);
    expect(planned).toContain("item-0");
    expect(planned).not.toContain("item-511");
    const verify = (target: string, prior: string | undefined, decisions: Record<string, string>) => {
      w.write(w.customer, {
        [state]: record(target, decisions, prior),
      });
      w.git(w.customer, "add", state);
      return w.update({ SM_TEMPLATE_TARGET: target, SM_TEMPLATE_STEP: "verify" });
    };
    expect(verify(next, undefined, { layout: "adapted" }).output).toContain("Record a decision for item-0");
    expect(verify(next, checkpoint.replace("d", "a"), { layout: "adapted" }).status).toBe(1);
    expect(verify(next, checkpoint, { layout: "adapted", "item-0": "applied" }).output).toContain(
      "Ask before reconsidering",
    );
    expect(verify(next, checkpoint, { layout: "adapted" }).status).toBe(0);
    w.commit(w.customer, {}, "review");
    const last = w.commit(w.template, { [index]: JSON.stringify([...history, page, fix]) }, "required");
    expect(plan(last)).toContain(checkpoint + "m");
    expect(verify(last, checkpoint + "m", { query: "adapted" }).status).toBe(0);
    w.commit(w.customer, {}, "review again");
    w.git(w.customer, "checkout", "-q", before);
    expect(plan(next)).toContain(checkpoint);
    expect(verify(next, checkpoint, { layout: "declined" }).status).toBe(0);
  });

  it("plans without writing, pins the merge and checks actual staged paths for declined changes", () => {
    const w = workspace();
    w.useTemplate();
    w.commit(w.customer, { "docs/old.md": null, "brand.ts": "custom" }, "customize");
    const before = w.head();
    const target = w.commit(
      w.template,
      { [index]: JSON.stringify([page, fix]), "src/page.ts": "new", "src/query.ts": "select 2" },
      "release",
    );
    expect(w.update().output).toContain(target);
    expect(w.status()).toBe("");
    const pinned = { SM_TEMPLATE_TARGET: target };
    const apply = { ...pinned, SM_TEMPLATE_STEP: "apply" };
    w.commit(w.template, { extra: "later" }, "new release");
    expect(w.update({ ...apply, SM_TEMPLATE_REF: "main" }).output).toContain("differs");
    expect(w.status()).toBe("");
    expect(w.update(apply).status).toBe(0);
    expect(w.head()).toBe(before);
    expect(w.exists("extra")).toBe(false);
    const verify = (query: string) => {
      w.write(w.customer, { [state]: record(target, { layout: "declined", query }) });
      w.git(w.customer, "add", state);
      return w.update({ ...pinned, SM_TEMPLATE_STEP: "verify" });
    };
    expect(verify("declined").output).toContain("Required change");
    expect(verify("applied").output).toContain("declined change layout");
    w.git(w.customer, "restore", "--staged", "--worktree", "--", "src/page.ts");
    expect(verify("applied").status).toBe(0);
    expect(w.read("src/query.ts")).toBe("select 2");
    expect(w.read("brand.ts")).toBe("custom");
    expect(w.exists("docs/old.md")).toBe(false);
  });

  it("honors restored choices over newer trailers and stops on dependencies of earlier declines", () => {
    const w = workspace();
    w.useTemplate();
    const older = w.commit(w.template, { [index]: JSON.stringify([page]) }, "first");
    const newer = w.commit(
      w.template,
      { [index]: JSON.stringify([page, { ...fix, dependsOn: ["layout"] }]) },
      "second",
    );
    w.commit(w.customer, { [state]: record(older, { layout: "declined" }) }, "restore\n\nTemplate-Commit: " + newer);
    expect(w.update().output).toContain('"base": "' + older + '"');
    expect(w.update({ SM_TEMPLATE_BASE: newer }).status).toBe(1);
    const verify = (layout: string) => {
      w.write(w.customer, { [state]: record(newer, { layout, query: "adapted" }) });
      w.git(w.customer, "add", state);
      return w.update({ SM_TEMPLATE_STEP: "verify", SM_TEMPLATE_TARGET: newer });
    };
    expect(verify("declined").output).toContain("depends on a declined");
    expect(verify("adapted").output).toContain("Ask before reconsidering");
  });

  it("stops on customization conflicts and refuses unresolved choices", () => {
    const w = workspace();
    w.useTemplate();
    w.commit(w.customer, { "src/query.ts": "custom SQL" }, "custom");
    const target = w.commit(w.template, { [index]: JSON.stringify([fix]), "src/query.ts": "new SQL" }, "required");
    const before = w.head();
    expect(w.update().output).toMatch(/"customized":\s*\[\s*"src\/query.ts"/);
    expect(w.update({ SM_TEMPLATE_TARGET: target, SM_TEMPLATE_STEP: "apply" }).status).toBe(1);
    expect(w.update({ SM_TEMPLATE_TARGET: target, SM_TEMPLATE_STEP: "verify" }).output).toContain("Resolve conflicts");
    expect(w.head()).toBe(before);
  });
  it("tracks a declined file through a move and refuses a claimed required fix missing from the draft", () => {
    const w = workspace();
    w.useTemplate();
    const old = w.commit(w.template, { [index]: JSON.stringify([page]) }, "original");
    w.commit(w.customer, { [state]: record(old, { layout: "declined" }) }, "keep layout");
    const move = {
      ...note("move", "optional", "src/new.ts"),
      files: ["src/page.ts", "src/new.ts"],
      renames: [["src/page.ts", "src/new.ts"]],
    };
    const target = w.commit(
      w.template,
      {
        [index]: JSON.stringify([page, move, fix]),
        "src/new.ts": "new page",
        "src/page.ts": null,
        "src/query.ts": "required SQL",
      },
      "move",
    );
    const settings = { SM_TEMPLATE_TARGET: target, SM_TEMPLATE_STEP: "verify" };
    w.write(w.customer, {
      "src/new.ts": "new page",
      "src/query.ts": "required SQL",
      [state]: record(target, { layout: "declined", move: "adapted", query: "applied" }),
    });
    w.git(w.customer, "add", "-A");
    expect(w.update(settings).output).toContain("declined change layout");
    w.git(w.customer, "rm", "-qf", "src/new.ts");
    expect(w.update(settings).status).toBe(0);
    w.git(w.customer, "restore", "--staged", "--worktree", "--", "src/query.ts");
    expect(w.update(settings).output).toContain("Files for query differ");
  });

  it("requires exact files for a new applied decision and validates the same untrimmed bytes as hosting", () => {
    const w = workspace();
    w.useTemplate();
    const target = w.commit(
      w.template,
      { [index]: JSON.stringify([page]), "src/page.ts": "new layout" },
      "optional layout",
    );
    const settings = { SM_TEMPLATE_TARGET: target, SM_TEMPLATE_STEP: "verify" };
    const verify = (raw: string) => {
      w.write(w.customer, { [state]: raw });
      w.git(w.customer, "add", state);
      return w.update(settings);
    };
    const applied = record(target, { layout: "applied" });
    expect(w.update(settings).output).toContain("Stage TEMPLATE_CHOICES.md");
    expect(verify("  " + applied).output).toContain("Invalid TEMPLATE_CHOICES");
    expect(verify(applied + " ".repeat(128 * 1024)).output).toContain("128 KiB");
    expect(verify(applied).output).toContain("Files for layout differ");
    expect(verify(record(target, { layout: "adapted" })).status).toBe(0);
  });

  it("rejects ambiguous history, invalid state and malformed note dependencies", () => {
    const w = workspace();
    w.useTemplate();
    w.commit(w.template, { [index]: JSON.stringify([{ ...page, dependsOn: ["layout"] }]) }, "bad");
    expect(w.update().output).toContain("dependency");
    w.commit(w.customer, { local: "a" }, "edit\n\nTemplate-Commit: " + w.first);
    expect(w.update().output).toContain("trailer alone");
    w.commit(w.customer, { [state]: "bad" }, "broken");
    expect(w.update().output).toContain("Invalid TEMPLATE_CHOICES");
  });
});
