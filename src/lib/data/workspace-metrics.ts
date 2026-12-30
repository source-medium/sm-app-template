/**
 * Workspace metric definitions on hosted dashboards (managed-app-v1).
 *
 * A workspace can replace any catalog metric. `/context` lists the active
 * replacements (`workspace_definitions`, catalog metric to revision). A page
 * declares which catalog metric each number it shows is (`Replaceable`), reads
 * every replaced one from SourceMedium at the grains it shows, and overlays
 * the values. Ratios the page computes then follow their inputs. A definition
 * that cannot answer the view leaves the standard value with a note; a failed
 * read leaves the number unknown, never the standard value.
 */
import "server-only";
import { z } from "zod";
import { salesChannelValues, type DateRange } from "../filters";
import type { TimeGrain } from "../time-grain";
import { bq, decodeRows } from "./decode";
import type { QueryResult } from "./bigquery-rest.server";
import { WarehouseError } from "./warehouse-error";

/** The contract allows this many `sm_channel` values in one read. */
const MAX_CHANNELS = 20;
/**
 * The `sm_channel` values the contract accepts (managed-app-v1 query request,
 * `workspace_metric.channels`). A selection with any other value keeps standard
 * numbers instead of sending a read the data API would refuse. Keep it equal to
 * the vendored contract's pattern; managed-api.test.ts checks.
 */
export const WORKSPACE_CHANNEL = /^[a-z][a-z0-9_.]{0,63}$/;

/** Active replacements by catalog metric, as `/context` lists them (read in managed-api.server.ts). */
export type Definitions = Record<string, number>;

export type WorkspaceInputs = Record<string, { keys: string[]; zero_when_absent: boolean }>;
type Window = {
  revisions?: Definitions;
  metric: string;
  revision: number;
  start: string;
  end: string;
  channels?: string[];
};
export type MetricRead = Window & ({ store: string; grain: TimeGrain } | { stores: string[]; grain: "store" });
export type Workspace = {
  inputs?: WorkspaceInputs;
  definitions: Definitions;
  read: (selection: MetricRead) => Promise<QueryResult>;
};

/**
 * How the page holds a number: exact decimal text for money, or a number.
 * `integer` is an INT64 the page's own query decodes to an exact bigint. Its
 * workspace value is still a number, because a workspace count can be scaled
 * or divided and need not be whole.
 */
export type ValueKind = "money" | "number" | "integer";
export type Value = string | number | null;
/**
 * A number a page shows, as the catalog metric a workspace can replace, and
 * what the page shows when that definition cannot answer: its standard value
 * (the default), its own division of the numbers shown (`ratio`), or nothing
 * (`hidden`, a number the page has no standard value for).
 */
export type Replaceable = { metric: string; label: string; kind: ValueKind; otherwise?: "ratio" | "hidden" };

/** What the page did with one active definition. */
export type MetricStatus = {
  dependencies?: Definitions;
  metric: string;
  label: string;
  revision: number;
  otherwise?: "ratio" | "hidden";
} & (
  | { state: "applied" }
  /** The definition cannot answer this view; the page shows what `otherwise` says. */
  | { state: "standard"; reason: string }
  /** A newer revision was published while the page loaded. */
  | { state: "changed" }
  | { state: "failed" }
);
export type WorkspaceStatus = readonly MetricStatus[];

type Values<F extends string> = Partial<Record<F, Value>>;
/** Values to show, with a zero for each standard number the page's own rows lack, in the type those rows hold. */
type FilledValues<F extends string> = Partial<Record<F, Value | bigint>>;

/** One page's overlay: the values that replace its own, by date, period and whole range. */
export type Overlay<F extends string> = {
  status: WorkspaceStatus;
  /**
   * Numbers that no longer come from the page's own query: the workspace's
   * values, or unknown after a failed read. A workspace value need not add
   * up across dates (a ratio or distinct count), so it is never summed.
   */
  replaced: F[];
  standard: F[];
  absent: Values<F>;
  absentSummary: FilledValues<F>;
  /** Each replaced number's last date with a row. */
  latest: Partial<Record<F, string | null>>;
  days: Map<string, Values<F>>;
  periods: Map<string, Values<F>>;
  total: Values<F>;
};

const decoder = (kind: ValueKind) => (kind === "money" ? bq.numeric() : bq.float64());

/** The `channels` a channel filter sends, or null when the contract cannot express it (a value it rejects, or too many). */
export function workspaceChannels(channel: string | null | undefined): string[] | undefined | null {
  const values = salesChannelValues(channel);
  if (values.length === 0) return undefined;
  return values.length > MAX_CHANNELS || !values.every((value) => WORKSPACE_CHANNEL.test(value)) ? null : values;
}

type Outcome =
  { state: "applied" } | { state: "standard"; reason: string } | { state: "changed" } | { state: "failed" };

function failure(error: unknown): Exclude<Outcome, { state: "applied" }> {
  if (!(error instanceof WarehouseError)) throw error;
  if (error.kind === "workspace_definition_unavailable") return { state: "standard", reason: error.reason ?? "" };
  if (error.kind === "workspace_definition_changed") return { state: "changed" };
  return { state: "failed" };
}

/**
 * A number uses one definition in every range a page reads. Precedence: a
 * newer revision (reload), then a definition that cannot answer one range
 * (standard everywhere), then a failed read (unknown everywhere).
 */
function combine(outcomes: readonly Outcome[]): Outcome {
  for (const state of ["changed", "standard", "failed"] as const) {
    const found = outcomes.find((outcome) => outcome.state === state);
    if (found) return found;
  }
  return { state: "applied" };
}

function statusOf(item: Replaceable, revision: number, outcome: Outcome, pins?: Definitions): MetricStatus {
  const dependencies = Object.fromEntries(Object.entries(pins ?? {}).filter(([key]) => key !== item.metric));
  return {
    ...(Object.keys(dependencies).length ? { dependencies } : {}),
    metric: item.metric,
    label: item.label,
    revision,
    ...(item.otherwise ? { otherwise: item.otherwise } : {}),
    ...outcome,
  };
}

const zero = (item: Replaceable) => (item.kind === "money" ? "0" : 0);
const standardZero = (item: Replaceable) => (item.kind === "integer" ? 0n : zero(item));

/** The page's numbers this workspace replaces. */
function active<F extends string>(workspace: Workspace | undefined, fields: Record<F, Replaceable>) {
  if (!workspace) return [];
  return (Object.entries(fields) as [F, Replaceable][]).flatMap(([field, item]) => {
    const revision = workspace.definitions[item.metric];
    const inputs = workspace.inputs?.[item.metric];
    const pins: Definitions | undefined = inputs ? {} : undefined;
    if (inputs && pins)
      for (const key of inputs.keys) {
        const pin = workspace.definitions[key];
        if (pin !== undefined) pins[key] = pin;
      }
    const absent = inputs?.zero_when_absent ? zero(item) : null;
    return revision ? [{ field, item, revision, pins, absent }] : [];
  });
}

type Series = { days: Map<string, Value>; periods: Map<string, Value>; total?: Value };

// Each series has a whole-range row. Its dates and period boundaries may
// differ from the page's. Never fill gaps with the standard metric.
async function series(
  workspace: Workspace,
  read: Extract<MetricRead, { store: string }>,
  kind: ValueKind,
): Promise<Series> {
  const result = await workspace.read(read);
  const { metric, grain } = read;
  const corrupt = () => WarehouseError.incompatible(metric, "metric_date");
  if (result.truncated) throw corrupt();
  const row = z.object({
    metric_date: bq.date().nullable(),
    metric_day: bq.date().nullable().optional(),
    [metric]: decoder(kind).nullable(),
  });
  const rows = decodeRows(row, result.rows, metric) as {
    metric_date: string | null;
    metric_day?: string | null;
    [key: string]: Value | undefined;
  }[];
  const days = new Map<string, Value>(),
    periods = new Map<string, Value>();
  // BigQuery GROUP BY GROUPING SETS returns no rows when nothing matches: an empty range.
  if (rows.length === 0) return { days, periods };
  let total: Value | undefined;
  for (const item of rows) {
    const value = item[metric] ?? null;
    const { metric_date: period, metric_day: day } = item;
    if (grain !== "day" && day === undefined) throw corrupt();
    if (day != null) {
      if (period !== null || grain === "day" || days.has(day)) throw corrupt();
      days.set(day, value);
    } else if (period !== null) {
      if (periods.has(period)) throw corrupt();
      periods.set(period, value);
    } else {
      if (total !== undefined) throw corrupt();
      total = value;
    }
  }
  if (total === undefined) throw corrupt();
  return { days: grain === "day" ? periods : days, periods, total };
}

/** One replaced number's read for one range: what happened, and its values when it worked. */
export type WorkspaceRead<F extends string> = {
  field: F;
  item: Replaceable;
  revision: number;
  outcome: Outcome;
  series?: Series;
  absent?: Value;
  pins?: Definitions;
};

/**
 * Read every replaced number of one store at the page's grain. Undefined when
 * the workspace replaces none of them. A channel filter is sent along; one the
 * contract cannot express keeps the standard values.
 */
export async function readWorkspace<F extends string>(
  workspace: Workspace | undefined,
  fields: Record<F, Replaceable>,
  filters: { storeId: string; range: DateRange; grain?: TimeGrain; channel?: string | null },
): Promise<WorkspaceRead<F>[] | undefined> {
  const reads = active(workspace, fields);
  if (!workspace || reads.length === 0) return;
  const channels = workspaceChannels(filters.channel);
  return Promise.all(
    reads.map(async ({ field, item, revision, pins, absent }): Promise<WorkspaceRead<F>> => {
      if (channels === null)
        return { field, item, revision, pins, outcome: { state: "standard", reason: "channel_selection" } };
      try {
        const values = await series(
          workspace,
          {
            metric: item.metric,
            revision,
            ...(pins ? { revisions: pins } : {}),
            store: filters.storeId,
            start: filters.range.from,
            end: filters.range.to,
            grain: filters.grain ?? "day",
            ...(channels ? { channels } : {}),
          },
          item.kind,
        );
        return { field, item, revision, pins, absent, outcome: { state: "applied" }, series: values };
      } catch (error) {
        return { field, item, revision, pins, outcome: failure(error) };
      }
    }),
  );
}

/**
 * The reads of every range a page compares (current and baselines), with one
 * outcome per number across all of them, so a comparison never sets a
 * workspace value against a standard one.
 */
export function alignReads<F extends string>(
  ranges: readonly (readonly WorkspaceRead<F>[] | undefined)[],
): (WorkspaceRead<F>[] | undefined)[] {
  const outcomes = new Map<F, Outcome[]>();
  for (const reads of ranges)
    for (const read of reads ?? []) outcomes.set(read.field, [...(outcomes.get(read.field) ?? []), read.outcome]);
  return ranges.map((reads) => reads?.map((read) => ({ ...read, outcome: combine(outcomes.get(read.field) ?? []) })));
}

/** The values one range's reads replace, in declaration order for notes and exports. */
export function workspaceOverlay<F extends string>(
  fields: Record<F, Replaceable>,
  reads: readonly WorkspaceRead<F>[],
): Overlay<F> {
  const overlay: Overlay<F> = {
    status: [],
    replaced: [],
    standard: [],
    absent: {},
    absentSummary: {},
    latest: {},
    days: new Map(),
    periods: new Map(),
    total: {},
  };
  const status: MetricStatus[] = [];
  const set = (target: Map<string, Values<F>>, date: string, field: F, value: Value) =>
    target.set(date, { ...target.get(date), [field]: value });
  const order = Object.keys(fields);
  for (const { field, item, revision, pins, absent, outcome, series: values } of [...reads].sort(
    (a, b) => order.indexOf(a.field) - order.indexOf(b.field),
  )) {
    status.push(statusOf(item, revision, outcome, pins));
    if (outcome.state === "standard") {
      overlay.standard.push(field);
      continue;
    }
    overlay.replaced.push(field);
    overlay.absent[field] = outcome.state === "applied" ? (absent ?? null) : null;
    if (outcome.state !== "applied" || !values) continue;
    for (const [date, value] of values.days) set(overlay.days, date, field, value);
    for (const [date, value] of values.periods) set(overlay.periods, date, field, value);
    if (values.total !== undefined) overlay.total[field] = values.total;
    overlay.latest[field] = [...values.days.keys()].sort().at(-1) ?? null;
  }
  // Every directly displayed summary input is a sum or count. Ratios
  // and workspace-only fields have no summary aggregate to fill.
  for (const field of Object.keys(fields) as F[]) {
    if (!fields[field].otherwise && !overlay.replaced.includes(field))
      overlay.absentSummary[field] = standardZero(fields[field]);
  }
  overlay.status = status;
  return overlay;
}

/** One range's overlay, for a page that reads a single range. */
export async function workspaceSeries<F extends string>(
  workspace: Workspace | undefined,
  fields: Record<F, Replaceable>,
  filters: { storeId: string; range: DateRange; grain?: TimeGrain; channel?: string | null },
): Promise<Overlay<F> | undefined> {
  const reads = await readWorkspace(workspace, fields, filters);
  return reads && workspaceOverlay(fields, reads);
}

/**
 * The page's rows with the overlay applied, over every date either side has.
 * A missing side contributes zero for sums and counts. A present NULL stays NULL.
 */
export function overlayDates<T, F extends string, R>(
  overlay: Overlay<F>,
  base: Map<string, T>,
  buckets: Map<string, Values<F>>,
  make: (row: T | undefined, date: string, values: FilledValues<F>) => R,
): R[] {
  return [...new Set([...base.keys(), ...buckets.keys()])]
    .sort()
    .map((date) => make(base.get(date), date, overlayValues(overlay, base.has(date), buckets.get(date))));
}

function overlayValues<F extends string>(overlay: Overlay<F>, hasBase: boolean, values?: Values<F>): FilledValues<F> {
  return { ...(!hasBase ? overlay.absentSummary : {}), ...overlay.absent, ...values };
}

/** An empty range on both sides stays unknown, even for sums. */
export function overlayTotal<F extends string>(overlay: Overlay<F>, hasBase: boolean): FilledValues<F> {
  if (!hasBase && !Object.keys(overlay.total).length)
    return Object.fromEntries(overlay.replaced.map((field) => [field, null])) as FilledValues<F>;
  return overlayValues(overlay, hasBase, overlay.total);
}

/** One store's replaced values for one period, and each one's last date with a row. */
export type StoreValues<F extends string> = { values: Values<F>; dates: Partial<Record<F, string | null>> };

/**
 * Read every replaced number for the whole roster, once per period (a null
 * period is skipped). A store a read returned no row for has a null value and
 * a null date, so its coverage is unknown. When the definition counts a missing
 * side as zero, the value is known and has no date of its own: the numbers with
 * rows date the store. A number whose read failed is unknown in every period
 * and leaves the page's coverage as it was.
 */
export async function workspaceStores<F extends string>(
  workspace: Workspace | undefined,
  fields: Record<F, Replaceable>,
  stores: string[],
  ranges: readonly (DateRange | null)[],
): Promise<{ status: WorkspaceStatus; replaced: F[]; periods: (Map<string, StoreValues<F>> | null)[] } | undefined> {
  const reads = active(workspace, fields);
  if (!workspace || reads.length === 0) return;
  const periods = ranges.map((range) =>
    range ? new Map(stores.map((id) => [id, { values: {}, dates: {} } as StoreValues<F>])) : null,
  );
  const status: MetricStatus[] = [];
  const replaced: F[] = [];
  await Promise.all(
    reads.map(async ({ field, item, revision, pins, absent }) => {
      const row = z.object({
        sm_store_id: bq.string(),
        latest_date: bq.date().nullable(),
        [item.metric]: decoder(item.kind).nullable(),
      });
      const results = await Promise.allSettled(
        ranges.map(async (range) => {
          if (!range) return null;
          const result = await workspace.read({
            metric: item.metric,
            revision,
            ...(pins ? { revisions: pins } : {}),
            stores,
            grain: "store",
            start: range.from,
            end: range.to,
          });
          const rows = decodeRows(row, result.rows, item.metric) as {
            sm_store_id: string;
            latest_date: string | null;
            [key: string]: Value | undefined;
          }[];
          const byStore = new Map(rows.map((entry) => [entry.sm_store_id, entry]));
          if (
            result.truncated ||
            byStore.size !== rows.length ||
            rows.some((entry) => !stores.includes(entry.sm_store_id))
          )
            throw WarehouseError.incompatible(item.metric, "sm_store_id");
          return byStore;
        }),
      );
      // One definition per number across every period the page compares.
      const outcome = combine(
        results.map((result): Outcome =>
          result.status === "rejected" ? failure(result.reason) : { state: "applied" },
        ),
      );
      status.push(statusOf(item, revision, outcome, pins));
      if (outcome.state === "standard") return;
      replaced.push(field);
      results.forEach((result, index) => {
        const byStore = outcome.state === "applied" && result.status === "fulfilled" ? result.value : null;
        for (const [id, entry] of periods[index] ?? []) {
          const found = byStore?.get(id);
          entry.values[field] = byStore && !found ? absent : (found?.[item.metric] ?? null);
          if (byStore && (found || absent === null)) entry.dates[field] = found?.latest_date ?? null;
        }
      });
    }),
  );
  const order = Object.keys(fields);
  const metrics = Object.values(fields).map((item) => (item as Replaceable).metric);
  status.sort((a, b) => metrics.indexOf(a.metric) - metrics.indexOf(b.metric));
  replaced.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { status, replaced, periods };
}

/** The earliest date, or null when any is missing: a number with no rows has no coverage. */
export function earliest(dates: readonly (string | null | undefined)[]): string | null {
  let first: string | null = null;
  for (const date of dates) {
    if (date == null) return null;
    if (first === null || date < first) first = date;
  }
  return first;
}

const REASONS: Record<string, string> = {
  cross_table: "it reads a different table than this view combines it with",
  missing_inputs: "a table, column or measure it reads is missing",
  beyond_confirmed_history: "the dates reach past the store's last confirmed day",
  invalid_definition: "the saved definition cannot be read",
  channel_selection: "this sales channel selection cannot be sent to it",
};

const why = (reason: string) => REASONS[reason] ?? "its workspace definition cannot answer this view";

function dependencyText(item: MetricStatus) {
  return item.dependencies
    ? " with " + joinWords(Object.entries(item.dependencies).map(([key, revision]) => `${key} v${revision}`))
    : "";
}

function joinWords(words: string[]) {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The definitions this page applied, with their revisions, or null when it applied none. */
export function workspaceSummary(status: WorkspaceStatus | undefined): string | null {
  const applied = (status ?? []).filter((item) => item.state === "applied");
  if (applied.length === 0) return null;
  return `Workspace ${applied.length === 1 ? "definition" : "definitions"} in use: ${joinWords(
    applied.map((item) => `${item.label} v${item.revision}${dependencyText(item)}`),
  )}.`;
}

const OTHERWISE = {
  standard: "uses the standard definition here",
  ratio: "uses the standard ratio here",
  hidden: "is not shown here",
} as const;

/** What each number shows instead of a workspace definition that cannot answer this view, and why. */
export function workspaceStandardNote(status: WorkspaceStatus | undefined): string | null {
  const standard = (status ?? []).filter(
    (item): item is Extract<MetricStatus, { state: "standard" }> => item.state === "standard",
  );
  if (standard.length === 0) return null;
  const mixed =
    standard.some((item) => !item.otherwise) && status?.some((item) => item.state === "applied" && !item.otherwise);
  return `${joinWords(
    standard.map(
      (item) =>
        `${item.label} ${OTHERWISE[item.otherwise ?? "standard"]} because ${why(item.reason)} (workspace v${item.revision}${dependencyText(item)})`,
    ),
  )}.${mixed ? " Ratios calculated here use both standard inputs when either input was skipped." : ""}`;
}

/** The definitions and revisions a page or download used, as `metric vN` pairs; empty when it used none. */
export function workspaceDefinitionsUsed(status: WorkspaceStatus | undefined): string {
  return (status ?? [])
    .filter((item) => item.state === "applied")
    .flatMap((item) => [
      `${item.metric} v${item.revision}`,
      ...Object.entries(item.dependencies ?? {}).map(([key, revision]) => `${key} v${revision}`),
    ])
    .join("; ");
}

/** The definitions an export could not use, as `metric vN: reason`; empty when it used them all. */
function workspaceDefinitionsSkipped(status: WorkspaceStatus): string {
  return status
    .flatMap((item) => (item.state === "standard" ? [`${item.metric} v${item.revision}: ${why(item.reason)}`] : []))
    .join("; ");
}

/** The CSV columns naming the definitions an export used and skipped; none when the workspace replaces nothing it shows. */
export function workspaceColumns(status: WorkspaceStatus | undefined) {
  return status
    ? [
        { header: "workspace_definitions", value: () => workspaceDefinitionsUsed(status) },
        { header: "workspace_definitions_skipped", value: () => workspaceDefinitionsSkipped(status) },
      ]
    : [];
}

/** A failed or outdated read, as the error the page shows; null when every read worked. */
export function workspaceProblem(
  status: WorkspaceStatus | undefined,
  prefix?: string,
): { title: string; remedy: string } | null {
  const list = status ?? [];
  const changed = list.filter((item) => item.state === "changed").map((item) => item.label);
  const failed = list.filter((item) => item.state === "failed").map((item) => item.label);
  if (!changed.length && !failed.length) return null;
  const title = (text: string) => (prefix ? `${prefix}: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text);
  if (changed.length)
    return {
      title: title("Workspace definition changed"),
      remedy: `A new revision of the workspace definition for ${joinWords(changed)} was published while this page loaded. Reload the page.`,
    };
  return {
    title: title("Custom workspace metric unavailable"),
    remedy: `Could not load the workspace definition for ${joinWords(failed)}. Reload the page to try again.`,
  };
}

/** What a view that reads no workspace definition says when the workspace has some (ReportPage). */
export const STANDARD_DEFINITIONS_NOTE =
  "This page uses SourceMedium's standard calculations. This workspace's own metric definitions apply on Overview, Performance tables and All stores, so their totals can differ.";

/**
 * A section that splits standard numbers (channel contributions, deductions,
 * new and repeat purchases) reconciles SourceMedium's standard amounts. Say
 * which workspace definitions it leaves out; null when it leaves out none.
 */
export function standardSectionNote(
  definitions: Definitions | undefined,
  section: string,
  items: readonly Replaceable[],
): string | null {
  const defined = items.filter((item) => definitions?.[item.metric]);
  if (defined.length === 0) return null;
  return `${section} uses SourceMedium's standard definitions, not the workspace ${joinWords(
    defined.map((item) => `${item.label} v${definitions?.[item.metric]}`),
  )}.`;
}

/** The page's active definitions for the agent handoff, so it reads the values on screen. */
export function workspaceFilters(definitions: Definitions | undefined, metrics: readonly string[]) {
  return Object.fromEntries(
    metrics.flatMap((metric) => (definitions?.[metric] ? [[metric, "v" + definitions[metric]]] : [])),
  );
}
