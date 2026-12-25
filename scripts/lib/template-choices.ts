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

export function updatePlan(list: Note[], previous: State | undefined, baseline: Note[], changed: Set<string>) {
  if (JSON.stringify(list.slice(0, baseline.length)) !== JSON.stringify(baseline))
    throw new Stop("The release rewrote earlier notes. Confirm the release before proceeding.");
  const baselineIds = new Set(baseline.map((item) => item.id));
  const prior = new Map(previous?.choices.map((item) => [item.id, item]));
  if ([...prior.keys()].some((key) => !baselineIds.has(key)))
    throw new Stop("Choices do not match the baseline. Confirm the restored version.");
  return list.map((item, index) => {
    const decision = prior.get(item.id)?.decision;
    return {
      ...item,
      review: index >= baseline.length || item.level === "required" || !!decision,
      decision,
      customized: item.files.filter((file) => changed.has(file)),
      declinedDependencies: item.dependsOn.filter((key) => prior.get(key)?.decision === "declined"),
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
  const selected = new Map(staged.choices.map((item) => [item.id, item.decision]));
  for (const item of plan) {
    const decision = selected.get(item.id);
    if (!decision && item.review) throw new Stop(`Record a decision for ${item.id}.`);
    if (decision === "declined" && item.level === "required") throw new Stop(`Required change: ${item.id}.`);
    if (item.decision === "declined" && decision !== "declined" && !options.reconsider.includes(item.id))
      throw new Stop(`Ask before reconsidering ${item.id}. Set SM_TEMPLATE_RECONSIDER to approved IDs only.`);
    // Don't reopen historical decisions just because a customer later edited
    // the file. Required fixes, however, must be rechecked on every update.
    if (
      decision === "applied" &&
      (item.level === "required" || item.decision !== "applied") &&
      item.files.some((path) => options.differs.has(path))
    )
      throw new Stop(`Files for ${item.id} differ from the release. Verify the changes and record an adaptation.`);
    if (decision !== "declined" && item.dependsOn.some((key) => selected.get(key) === "declined"))
      throw new Stop(`${item.id} depends on a declined change. Resolve both decisions together.`);
  }
  if (plan.filter((item) => selected.has(item.id)).length !== selected.size)
    throw new Stop("Unknown template decision.");
  for (const [index, item] of plan.entries()) {
    if (selected.get(item.id) === "declined" && !options.reviewed.includes(item.id)) {
      // Later notes list both sides of moves. Follow them even across
      // releases that have already been considered by this copy.
      const paths = new Set(item.files);
      for (const later of plan.slice(index + 1)) {
        for (const [from, to] of later.renames ?? []) if (paths.has(from)) paths.add(to);
      }
      if ([...paths].some((path) => options.touched.has(path)))
        throw new Stop(
          `Review staged files for declined change ${item.id}. Remove it or confirm shared-file review with SM_TEMPLATE_REVIEWED.`,
        );
    }
  }
}
