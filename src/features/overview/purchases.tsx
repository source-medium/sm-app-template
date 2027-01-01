import "server-only";
import { DataTable } from "@/components/patterns/data-table";
import { KpiCard, kpiStrip } from "@/components/patterns/kpi-card";
import { changeCell, kpiDelta } from "@/components/patterns/kpi-delta";
import { decimalToNumber, ratio, toUnits, fromUnits } from "@/lib/data/decimal";
import { formatMeasure, formatMoney, formatMoneyIn, formatMultiple, formatPercent } from "@/lib/format";
import { newCustomerShare } from "@/lib/summary-measures";
import { cn } from "@/lib/utils";
import type { PurchaseMix, PurchaseMeasures } from "./queries";
import { SectionHeader } from "@/components/patterns/section-header";

/** The standard headline total less both groups. It reconciles the summary's own totals, never a workspace definition. */
export function unclassified(mix: PurchaseMix | null): PurchaseMeasures {
  const totals = mix?.total,
    first = mix?.first,
    repeat = mix?.repeat;
  return {
    netRevenue:
      totals?.netRevenue == null || first?.netRevenue == null || repeat?.netRevenue == null
        ? null
        : fromUnits(toUnits(totals.netRevenue) - toUnits(first.netRevenue) - toUnits(repeat.netRevenue)),
    orders:
      totals?.orders == null || first?.orders == null || repeat?.orders == null
        ? null
        : totals.orders - first.orders - repeat.orders,
  };
}

/** Orders that count toward neither group: Retail, Wholesale, and those whose customer the store does not know. */
const NEITHER_GROUP = "Retail, Wholesale and orders without a known customer are in neither group.";

/** New customers' part of the orders, what they brought in for all ad spend, and what each of their orders cost. */
export function newCustomerRatios(mix: PurchaseMix | null) {
  const spend = decimalToNumber(mix?.adSpend ?? null);
  return {
    share: newCustomerShare(mix?.first.orders ?? null, mix?.repeat.orders ?? null),
    mer: ratio(decimalToNumber(mix?.first.netRevenue ?? null), spend),
    cac: ratio(spend, mix?.first.orders ?? null),
  };
}

export function OverviewPurchases({
  current,
  previous,
  comparedTo,
  currency,
}: {
  current: PurchaseMix | null;
  previous: PurchaseMix | null;
  comparedTo?: string;
  /** The store's reporting currency (ReportContext.currency), or null when unknown. */
  currency: string | null;
}) {
  const money = formatMoneyIn(currency);
  const ratios = newCustomerRatios(current);
  const earlier = newCustomerRatios(previous);
  // Orders were placed, but none by a customer counted as new or repeat: say why the figures are blank.
  const noneCounted = Boolean(current?.total.orders) && !current?.first.orders && !current?.repeat.orders;
  const rows = (["first", "repeat", "unclassified"] as const).map((key) => {
    const measures = key === "unclassified" ? unclassified(current) : current?.[key];
    const baseline = key === "unclassified" ? unclassified(previous) : previous?.[key];
    const revenue = measures?.netRevenue ?? null;
    const orders = measures?.orders ?? null;
    return {
      id: key,
      cells: {
        purchase: {
          display:
            key === "first"
              ? "New-customer orders"
              : key === "repeat"
                ? "Repeat-customer orders"
                : "Unclassified balance",
        },
        revenue: { display: formatMoney(revenue, currency) },
        orders: { display: formatMeasure(orders) },
        average: {
          display: formatMoney(key === "unclassified" ? null : ratio(decimalToNumber(revenue), orders), currency),
        },
        change: changeCell(kpiDelta(revenue, baseline?.netRevenue ?? null, money, "higher")),
      },
    };
  });
  return (
    <section aria-labelledby="purchases-heading" className="flex flex-col gap-3">
      <SectionHeader
        id="purchases-heading"
        title="New vs repeat purchases"
        description={`Published new- and repeat-customer order measures for the selected store, dates and sales channel. Counts are orders, not unique people. The balance is the headline total less both groups. Adjustments can affect revenue and counts independently, so the balance has no per-order average.${comparedTo ? ` Revenue change vs ${comparedTo}.` : ""}`}
      />
      <div className={cn(kpiStrip, "sm:grid-cols-3")}>
        <KpiCard
          compact
          label="New customer % of orders"
          description={`New-customer orders divided by new- and repeat-customer orders. It counts orders, not people. ${NEITHER_GROUP}`}
          value={formatPercent(ratios.share)}
          deltas={
            comparedTo
              ? [kpiDelta(ratios.share, earlier.share, formatPercent, "neutral", `vs ${comparedTo}`)]
              : undefined
          }
        />
        <KpiCard
          compact
          label="New customer MER"
          description="New-customer net revenue divided by all ad spend. This is a blended ratio, not ad-platform attributed ROAS."
          value={formatMultiple(ratios.mer)}
          deltas={
            comparedTo ? [kpiDelta(ratios.mer, earlier.mer, formatMultiple, "higher", `vs ${comparedTo}`)] : undefined
          }
        />
        <KpiCard
          compact
          label="Customer acquisition cost"
          description="All ad spend divided by new-customer orders."
          value={money(ratios.cac)}
          deltas={comparedTo ? [kpiDelta(ratios.cac, earlier.cac, money, "lower", `vs ${comparedTo}`)] : undefined}
        />
      </div>
      {noneCounted && (
        <p className="text-sm text-muted-foreground">
          None of these orders count as new or repeat purchases. {NEITHER_GROUP}
        </p>
      )}
      <DataTable
        caption="New vs repeat purchases"
        paginate={false}
        columns={[
          { key: "purchase", header: "Purchase type", sortable: false },
          { key: "revenue", header: "Net revenue", align: "right", sortable: false },
          { key: "orders", header: "Orders", align: "right", sortable: false },
          { key: "average", header: "AOV", align: "right", sortable: false },
          ...(comparedTo
            ? [{ key: "change", header: "Revenue change", align: "right" as const, sortable: false }]
            : []),
        ]}
        rows={rows}
      />
    </section>
  );
}
