import { z } from "zod";

export class Stop extends Error {}
export const INDEX = "updates/index.json";
export const CHOICES = "TEMPLATE_CHOICES.md";
const id = z.string().regex(/^[a-z][a-z0-9-]{0,79}$/);
const text = z.string().trim().min(1);
const note = z.strictObject({
  id,
  level: z.enum(["required", "recommended", "optional"]),
  why: text,
  files: z.array(text).min(1),
  dependsOn: z.array(id),
  renames: z.array(z.tuple([text, text])).optional(),
  verify: text,
  custom: text,
});
type Note = z.infer<typeof note>;

function parse<T>(raw: string, schema: z.ZodType<T>, file: string): T {
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new Stop(`Invalid ${file}. Check the format in docs/updating.md.`);
  }
}

export function notes(raw: string): Note[] {
  const list = parse(raw, z.array(note).min(1), INDEX);
  const known = new Set<string>();
  for (const change of list) {
    if (known.has(change.id) || change.dependsOn.some((key) => !known.has(key)))
      throw new Stop(`Duplicate ID or missing earlier dependency for ${change.id}.`);
    if (change.renames?.some((pair) => pair.some((path) => !change.files.includes(path))))
      throw new Stop(`List both sides of each rename in ${change.id}.`);
    known.add(change.id);
  }
  return list;
}

const state = z.strictObject({
  checkpoint: z
    .string()
    .max(3 + 65536)
    .regex(/^v1:[amd-]+$/)
    .optional(),
  through: z.string().regex(/^[a-f0-9]{40}$/),
  choices: z
    .array(z.strictObject({ id, decision: z.enum(["applied", "adapted", "declined"]), reason: text.max(500) }))
    .max(512),
});
type State = z.infer<typeof state>;

export function choices(raw: string): State {
  if (Buffer.byteLength(raw) > 128 * 1024) throw new Stop("Keep TEMPLATE_CHOICES.md within 128 KiB.");
  const header = /^# Template choices\r?\n\s*```json\r?\n([\s\S]*?)\r?\n```(?:\r?\n|$)/.exec(raw);
  const result = parse(header?.[1] ?? "", state, CHOICES);
  if (new Set(result.choices.map((item) => item.id)).size !== result.choices.length)
    throw new Stop(`Duplicate decisions in ${CHOICES}.`);
  return result;
}

// Stable positions come from the append-only index at the recorded release.
// Reasons remain in Git. The next review only needs the previous decisions.
const codes = { applied: "a", adapted: "m", declined: "d" } as const;
type Decision = State["choices"][number]["decision"];
const decoded = new Map<string, Decision>((Object.keys(codes) as Decision[]).map((key) => [codes[key], key]));

export function checkpoint(plan: ReturnType<typeof updatePlan>) {
  const last = plan.findLastIndex((item) => item.decision !== undefined);
  if (last < 0) return undefined;
  const entries = plan.slice(0, last + 1).map(({ decision }) => (decision ? codes[decision] : "-"));
  return "v1:" + entries.join("");
}

function decisions(list: Note[], state?: State) {
  const result = new Map<string, Decision>();
  const history = state?.checkpoint?.slice(3) ?? "";
  if (history.length > list.length) throw new Stop("Checkpoint exceeds the restored release.");
  for (const [index, note] of list.entries()) {
    const decision = decoded.get(history.charAt(index));
    if (decision) result.set(note.id, decision);
  }
  // Fresh decisions explicitly override history, subject to verifyChoices.
  for (const { id, decision } of state?.choices ?? []) result.set(id, decision);
  return result;
}

export function updatePlan(list: Note[], previous: State | undefined, baseline: Note[], changed: Set<string>) {
  if (JSON.stringify(list.slice(0, baseline.length)) !== JSON.stringify(baseline))
    throw new Stop("The release rewrote earlier notes. Confirm the release before proceeding.");
  const baselineIds = new Set(baseline.map((item) => item.id));
  const prior = decisions(baseline, previous);
  if ([...prior.keys()].some((key) => !baselineIds.has(key)))
    throw new Stop("Choices do not match the baseline. Confirm the restored version.");
  const moves = list.flatMap((note, index) => (note.renames ?? []).map(([from, to]) => ({ index, from, to })));
  return list.map((item, index) => {
    const paths = new Set(item.files);
    for (const move of moves) if (move.index > index && paths.has(move.from)) paths.add(move.to);
    const affected = [...paths];
    const decision = prior.get(item.id);
    return {
      ...item,
      review: index >= baseline.length || item.level === "required",
      decision,
      affected,
      customized: affected.filter((file) => changed.has(file)),
      declinedDependencies: item.dependsOn.filter((key) => prior.get(key) === "declined"),
    };
  });
}

export function verifyChoices(
  plan: ReturnType<typeof updatePlan>,
  staged: State,
  target: string,
  options: { reconsider: string[]; reviewed: string[]; touched: Set<string>; differs: Set<string> },
) {
  if (staged.through !== target) throw new Stop("Stage choices for the pinned template commit.");
  if (staged.checkpoint && staged.checkpoint !== checkpoint(plan))
    throw new Stop("Copy the checkpoint from this plan unchanged. Record edits in choices.");
  const selected = decisions(plan, staged);
  for (const item of plan) {
    const decision = selected.get(item.id);
    // Prior decisions stay mandatory even when the plan no longer prints them.
    if (!decision && (item.review || item.decision)) throw new Stop(`Record a decision for ${item.id}.`);
    if (decision === "declined" && item.level === "required") throw new Stop(`Required change: ${item.id}.`);
    if (item.decision === "declined" && decision !== "declined" && !options.reconsider.includes(item.id))
      throw new Stop(`Ask before reconsidering ${item.id}. Set SM_TEMPLATE_RECONSIDER to approved IDs only.`);
    // Don't reopen historical decisions just because a customer later edited
    // the file. Required fixes, however, must be rechecked on every update.
    if (
      decision === "applied" &&
      (item.level === "required" || item.decision !== "applied") &&
      item.affected.some((path) => options.differs.has(path))
    )
      throw new Stop(`Files for ${item.id} differ from the release. Verify the changes and record an adaptation.`);
    if (decision !== "declined" && item.dependsOn.some((key) => selected.get(key) === "declined"))
      throw new Stop(`${item.id} depends on a declined change. Resolve both decisions together.`);
  }
  if (plan.filter((item) => selected.has(item.id)).length !== selected.size)
    throw new Stop("Unknown template decision.");
  for (const item of plan) {
    if (selected.get(item.id) === "declined" && !options.reviewed.includes(item.id)) {
      if (item.affected.some((path) => options.touched.has(path)))
        throw new Stop(
          `Review staged files for declined change ${item.id}. Remove it or confirm shared-file review with SM_TEMPLATE_REVIEWED.`,
        );
    }
  }
}
