import { execFileSync } from "node:child_process";
import { INDEX, notes, updatePlan } from "./lib/template-choices";

const base = process.env.UPDATE_BASE;
if (!base || !/^[a-f0-9]{40}$/.test(base)) throw new Error("Missing review base");
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const baseline = git("ls-tree", base, "--", INDEX) ? notes(git("show", base + ":" + INDEX)) : [];
const list = notes(git("show", "HEAD:" + INDEX));
updatePlan(list, undefined, baseline, new Set());
if (
  list.length === baseline.length &&
  !git("diff", "--unified=0", base, "HEAD", "--", "updates/no-impact.md")
    .split("\n")
    .some((line) => /^\+No customer impact: \S/.test(line))
)
  throw new Error("Add a release note or a reviewed 'No customer impact: <reason>' line in updates/no-impact.md.");
