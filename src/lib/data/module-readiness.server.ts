import "server-only";
import { cache } from "react";
import { appConfig } from "@/app.config";
import { requireViewer } from "@/lib/auth/require-viewer";
import { sampleHasSource, SAMPLE_STORES } from "@/lib/sample/stores";
import { CACHE_POLICY } from "./query-cache";
import { loadReportMetadata } from "./report-metadata.server";
import { loadStores } from "./stores.server";
import { WarehouseError } from "./warehouse-error";

export type ModuleAvailability = {
  missing: Record<string, string>;
  unknown: string[];
  missingSources?: Record<string, string>;
};

const sourceLabels: Readonly<Record<string, string>> = {
  obt_customer_support_ticket_messages: "Support message data",
  obt_customer_support_tickets: "Support ticket data",
  rpt_subscription_signup_cohort_retention: "Subscription data",
  dim_subscriptions: "Subscription data",
  obt_subscriptions: "Subscription data",
  obt_subscription_charges: "Subscription data",
  rpt_subscriptions_performance_daily: "Subscription data",
  obt_order_lines: "Order item data",
  obt_orders: "Order data",
  obt_inventory_positions: "Inventory data",
  obt_purchase_journeys_with_mta_models: "Customer journey data",
  fct_order_attribution_signals: "Order attribution data",
  rpt_fulfillment_backlog_daily: "Fulfillment data",
  rpt_support_backlog_daily: "Support ticket data",
  rpt_shopify_order_fulfillment: "Fulfillment data",
};

export const loadModuleAvailability = cache(async (storeId: string): Promise<ModuleAvailability> => {
  const access = await requireViewer({ storeId });
  const reports = appConfig.nav.filter((item) => item.scope !== "all-stores" || access.storeId === null);
  const requirements = reports.flatMap((item) => [
    ...(item.requirement
      ? [{ href: item.href, dataNeeded: item.dataNeeded, ...item.requirement, portfolio: item.scope === "all-stores" }]
      : []),
    ...Object.entries(item.sections ?? {}).flatMap(([key, source]) =>
      [source, ...(source.alsoRequires ?? [])].map((part) => ({
        href: item.href + "#" + key,
        ...part,
        emptyReason: source.emptyReason,
        dataNeeded: item.dataNeeded,
        portfolio: false,
      })),
    ),
  ]);
  const relations = [...new Set(requirements.map((r) => r.relation))];
  const missing = new Map<string, string>();
  const unknown: string[] = [];
  const missingSources: Record<string, string> = {};
  function markMissing(report: (typeof requirements)[number], reason: string) {
    missing.set(report.href, reason);
    const label = sourceLabels[report.relation];
    if (label) missingSources[report.href] = label;
  }
  function availability(): ModuleAvailability {
    for (const item of reports) {
      const sections = Object.keys(item.sections ?? {}).map((key) => item.href + "#" + key);
      if (!sections.length) continue;
      if (sections.every((key) => missing.has(key))) {
        const primary = sections.find((key) => key === item.href + "#" + item.href.slice(1)) ?? sections[0];
        const reason = primary && missing.get(primary);
        if (reason) missing.set(item.href, reason);
      } else if (sections.every((key) => missing.has(key) || unknown.includes(key))) unknown.push(item.href);
    }
    return { missing: Object.fromEntries(missing), unknown, missingSources };
  }
  const emptyReason = (report: (typeof requirements)[number]) =>
    report.emptyReason ?? `This store has no published ${report.dataNeeded?.toLowerCase() ?? "records"} yet.`;
  if (access.mode === "sample") {
    for (const report of requirements) {
      const covered = report.portfolio
        ? SAMPLE_STORES.some((store) => sampleHasSource(store.id, report.relation))
        : sampleHasSource(storeId, report.relation);
      if (!covered) markMissing(report, emptyReason(report));
    }
    return availability();
  }
  const schema = access.warehouse.table("obt_orders").replace(/\.obt_orders`$/, ".INFORMATION_SCHEMA.COLUMNS`");
  const [metadata, columns] = await Promise.all([
    Promise.all(
      Array.from({ length: Math.ceil(relations.length / 12) }, (_, index) =>
        loadReportMetadata(storeId, relations.slice(index * 12, index * 12 + 12)),
      ),
    ),
    access.warehouse
      .query(
        {
          name: "module_columns",
          cache: CACHE_POLICY.schema,
          sql: `SELECT table_name, column_name FROM ${schema} WHERE table_name IN UNNEST(JSON_VALUE_ARRAY(@relations))
      AND column_name IN UNNEST(JSON_VALUE_ARRAY(@fields))`,
          params: [
            { name: "store_id", type: "STRING", value: storeId },
            { name: "relations", type: "STRING", value: JSON.stringify(relations) },
            {
              name: "fields",
              type: "STRING",
              value: JSON.stringify([...new Set(["sm_store_id", ...requirements.flatMap((r) => r.fields ?? [])])]),
            },
          ],
        },
        { signal: AbortSignal.timeout(2500) },
      )
      .then((r) => r.rows)
      .catch((error) => {
        if (!(error instanceof WarehouseError)) throw error;
        return null;
      }),
  ]);
  const sources = metadata.flatMap((m) => m.sources);
  // A newly delivered table can precede its first dictionary observation.
  // Check store coverage once per unknown relation, separately from any report filters.
  const unobserved = new Map<string, string[]>();
  for (const report of requirements) {
    const evidence = sources.find((s) => s.relation === report.relation);
    const fields =
      columns && new Set(columns.filter((c) => c.table_name === report.relation).map((c) => c.column_name));
    const absent = fields && ["sm_store_id", ...(report.fields ?? [])].filter((f) => !fields.has(f));
    if (absent?.length)
      markMissing(
        report,
        fields?.size
          ? `Required fields missing from ${report.relation}: ${absent.join(", ")}.`
          : `This connection needs access to ${report.relation}.`,
      );
    else if (report.portfolio && columns && evidence?.hasData !== true) {
      // The selected store can prove a portfolio is populated. An empty store cannot prove the whole roster is empty.
      try {
        const stores = await loadStores();
        const checked = await access.warehouse.query(
          {
            name: "module_portfolio_coverage",
            cache: CACHE_POLICY.observation,
            sql: `SELECT EXISTS(SELECT 1 FROM ${access.warehouse.table(report.relation)} WHERE sm_store_id IN UNNEST(JSON_VALUE_ARRAY(@store_ids))) AS has_rows`,
            params: [{ name: "store_ids", type: "STRING", value: JSON.stringify(stores.map((s) => s.id)) }],
          },
          { signal: AbortSignal.timeout(2500) },
        );
        const hasRows = checked.rows[0]?.has_rows;
        if (hasRows === false || hasRows === "false") markMissing(report, emptyReason(report));
        else if (hasRows !== true && hasRows !== "true") unknown.push(report.href);
      } catch (error) {
        if (!(error instanceof WarehouseError)) throw error;
        unknown.push(report.href);
      }
    } else if (evidence?.hasData === false && !report.portfolio) markMissing(report, emptyReason(report));
    else if (columns && evidence?.hasData !== true && evidence?.consistency !== "inconsistent" && !report.portfolio) {
      const hrefs = unobserved.get(report.relation) ?? [];
      hrefs.push(report.href);
      unobserved.set(report.relation, hrefs);
    } else if (!columns || evidence?.hasData !== true) unknown.push(report.href);
  }
  if (unobserved.size) {
    const sql = [...unobserved.keys()]
      .map(
        (relation) =>
          `SELECT '${relation}' AS relation, EXISTS(SELECT 1 FROM ${access.warehouse.table(relation)} WHERE sm_store_id = @store_id) AS has_rows`,
      )
      .join("\nUNION ALL\n");
    const checks = await access.warehouse
      .query(
        {
          name: "module_store_coverage",
          cache: CACHE_POLICY.observation,
          sql,
          params: [{ name: "store_id", type: "STRING", value: storeId }],
        },
        { signal: AbortSignal.timeout(2500) },
      )
      .catch((error) => {
        if (!(error instanceof WarehouseError)) throw error;
        return null;
      });
    for (const [relation, hrefs] of unobserved) {
      const hasRows = checks?.rows.find((row) => row.relation === relation)?.has_rows;
      for (const href of hrefs) {
        if (hasRows === false || hasRows === "false") {
          const report = requirements.find((r) => r.href === href && r.relation === relation);
          if (report) markMissing(report, emptyReason(report));
        } else if (hasRows !== true && hasRows !== "true") unknown.push(href);
      }
    }
  }
  return availability();
});
