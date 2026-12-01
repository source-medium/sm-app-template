import { Disclosure } from "@/components/ui/disclosure";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/patterns/data-table";
import {
  formatCount,
  formatDate,
  formatLabel,
  formatMeasure,
  formatMoney,
  formatMonth,
  formatPercent,
  formatUtcObservation,
} from "@/lib/format";
import { modules, waitingTime, type CommerceModule } from "./modules";

const descriptions: Partial<Record<CommerceModule, string>> = {
  "subscriber-movement": "Unique subscriber activity by day. One subscriber can hold several subscriptions.",
  "subscriber-cohorts":
    "Compare equally mature months. Each cell is the percentage of the original signup cohort retained. A blank is a month the cohort has not reached.",
  "cancel-reasons":
    "Includes subscriptions started and cancelled on the same day. The movement balance excludes these same-day cancellations. Reasons are grouped by product variant and billing cadence. Unrecorded reasons stay visible. Save rates require cancellation-flow entries and outcomes.",
  "mrr-exposure":
    "Current monthly run rate by currency, excluding identified bundle components. The excluded count shows where bundle pricing needs reconciliation. A total is unknown when any included subscription has unknown monthly revenue. Dunning shows payment recovery exposure when all active providers in the currency report a dunning signal.",
  collections:
    "Settled Recharge charges net of refunds, by processing date and currency. Checkout and recurring charges are listed separately.",
  "billing-queue":
    "Recharge charges scheduled in the next 30 days and current failed charges. Examine the error and next retry. Scheduled amounts may change before collection.",
  "first-renewal":
    "A paid charge is a settled Recharge charge with a positive amount after refunds. A later paid recurring charge within 90 days of the first paid charge counts once. Only completed observation windows are shown. Subscribers without a stable ID are excluded.",
  "cohort-value":
    "Settled Recharge revenue per original Recharge subscriber over their first 90 calendar days, by charge currency. Includes subscribers with no collected revenue in that currency. Only mature signup cohorts with linked charge coverage appear.",
  "stock-cover":
    "Eligible stock across the store divided by average daily gross units ordered over the last 28 completed days. Oversold variants have zero days of cover. Unmatched positions are excluded.",
  "renewal-stock":
    "Next scheduled renewal per active subscription over the next 30 days. Compares matched variants across the store. Unmatched or unavailable stock is unknown. Orders, skips and replenishments can change this estimate.",
  "service-quality":
    "Tickets closed during the selected period. Median elapsed resolution hours and average recorded CSAT by team and channel. Responses show the denominator for the score.",
  "closed-tickets":
    "Most recent closure of each ticket, grouped by its local close date. Compare with tickets opened during the same period.",
  "first-reply":
    "Tickets initiated by customers during the selected period. Responses use the first public agent message sent after ticket creation. Coverage shows which tickets have an observed reply.",
  "model-comparison":
    "Warehouse purchase-journey credit by marketing channel within the configured lookback (default 120 days). Date selection uses purchase date. Each model assigns its own eligible credit.",
  "fulfillment-history": "Latest recorded UTC observation on each day.",
  "support-history": "Latest recorded UTC observation on each day.",
  "shipping-speed":
    "Orders created in the selected period. First shipment measures order creation to the first observed successful fulfillment. Transit measures that shipment’s observed dispatch to delivery. Counts show timing coverage.",
  "fulfillment-age": "Every open record is included in the counts. The worklist below shows the oldest 100.",
  "service-age": "Every open record is included in the counts. The worklist below shows the oldest 100.",
  fulfillment: "Up to 100 outstanding Shopify orders, oldest first. Age runs from order creation.",
  "customer-service": "Shows up to 100 tickets. Age runs from ticket creation.",
  inventory: "Up to 100 eligible stock positions by source and location, lowest available quantity first.",
  "subscription-list": "Up to 100 subscriptions created in the selected period, newest first.",
  attribution: "Every valid order counts once, including orders with missing or conflicting evidence.",
};

const moneyColumns = new Set([
  "Active monthly run rate",
  "Monthly run rate in payment recovery",
  "Collected net of refunds",
  "Charge amount",
  "90-day net revenue per subscriber",
]);
const quantityColumns = new Set([
  "Waiting time",
  "Units fulfillable",
  "Available units",
  "Eligible orders",
  "Units sold in 28 days",
  "Days of cover",
  "Potential shortfall",
  "Units due",
  "Cohort size",
  "Subscriptions ended",
  "Excluded bundle components",
  "Settled charges",
  "Paid renewal within 90 days",
  "Eligible subscribers",
  "Renewal (%)",
  "Closed tickets",
  "Median resolution (hours)",
  "Average CSAT",
  "CSAT responses",
  "Tickets opened",
  "Observed replies",
  "Median first reply (hours)",
  "Open records",
  "Observed help desks",
  "Help desks in period",
  "First-touch orders",
  "Last-touch orders",
  "Observed fulfillments",
  "Median fulfillment (hours)",
  "Observed transit times",
  "Median transit (hours)",
]);
const categoryColumns = new Set(["Billing type", "Billing status", "Channel", "Status"]);
export function CommerceWorklist({ section, rows }: { section: CommerceModule; rows: string[][] }) {
  const { heading, headers } = modules[section];
  const [summary, ...method] = (descriptions[section] ?? "").split(/(?<=\.) /);
  const columns: DataTableColumn[] = headers.map((header) => ({
    key: header,
    header,
    sortable: true,
    align: quantityColumns.has(header) || moneyColumns.has(header) ? "right" : "left",
  }));
  const orders = section === "attribution" ? rows.reduce((sum, row) => sum + BigInt(row[1] ?? 0), 0n) : 0n;
  if (section === "attribution")
    columns.push({ key: "share", header: "Share of eligible orders", align: "right", sortable: true });
  const records: DataTableRow[] = rows.map((row, index) => {
    const cells: DataTableRow["cells"] = {};
    headers.forEach((header, i) => {
      let raw = row[i] ?? "Unknown";
      if (section === "stock-cover" && header === "Days of cover" && raw === "Unknown" && row[3] === "0")
        raw = "No recent sales";
      if (section === "renewal-stock" && raw === "Unknown") {
        if (header === "Variant") raw = "Unmatched variant";
        if (header === "Available units" || header === "Potential shortfall")
          raw = row[1] === "Unknown" ? "Unknown · variant unmatched" : "Unknown · no stock observation";
      }
      const numeric = columns[i]?.align === "right";
      const value = /^-?\d+$/.test(raw) ? BigInt(raw) : null;
      const decimal = /^-?\d+(?:\.\d+)?$/.test(raw);
      let display = raw;
      if (header === "Waiting time") display = waitingTime(value);
      else if (moneyColumns.has(header) && decimal) {
        const currency = row[headers.findIndex((label) => label === "Currency")] ?? "";
        display = formatMoney(raw, /^[A-Z]{3}$/.test(currency) ? currency : null);
      } else if (numeric && decimal) {
        display = value === null ? formatMeasure(raw) : formatCount(value);
        if (header === "Days of cover") display = Number(raw).toFixed(1);
        if (header === "Renewal (%)") display = formatPercent(Number(raw) / 100);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        display = header.toLowerCase().includes("month") ? formatMonth(raw) : formatDate(raw);
      } else if (header.endsWith("(UTC)")) {
        display = formatUtcObservation(raw);
      } else if (categoryColumns.has(header)) display = formatLabel(raw);
      cells[header] = {
        display,
        sort: numeric ? (value ?? (decimal ? Number(raw) : null)) : raw,
        tone: header === "Available units" && value !== null && value <= 0n ? "bad" : undefined,
      };
    });
    if (section === "attribution") {
      const share = orders > 0n ? Number(row[1]) / Number(orders) : null;
      cells.share = { display: formatPercent(share), sort: share };
    }
    return { id: String(index), cells };
  });
  const defaultSortLabels: Partial<Record<CommerceModule, string>> = {
    fulfillment: "Oldest first",
    "customer-service": "Oldest first",
    "stock-cover": "Fewest days of cover",
    "renewal-stock": "Largest shortfall",
    inventory: "Lowest stock first",
    "first-renewal": "Newest cohort first",
    "cohort-value": "Newest cohort first",
    "cancel-reasons": "Most endings first",
    "subscriber-movement": "Newest day first",
    "shipping-speed": "Newest week first",
    "subscription-list": "Newest first",
  };
  const leadingColumns: Partial<Record<CommerceModule, string[]>> = {
    inventory: ["Product", "Location", "Available units", "SKU"],
    fulfillment: ["Order", "Waiting time"],
    "customer-service": ["Ticket", "Waiting time"],
    "cohort-value": ["Signup month", "90-day net revenue per subscriber", "Currency"],
    "stock-cover": ["Product", "Variant", "Days of cover", "Available units"],
    "renewal-stock": ["Product", "Variant", "Potential shortfall", "Units due", "Available units"],
    "first-renewal": ["First payment month", "Renewal (%)"],
    "service-quality": ["Team", "Median resolution (hours)", "Average CSAT"],
    "shipping-speed": ["Order creation week", "Median fulfillment (hours)", "Median transit (hours)"],
  };
  const priority = leadingColumns[section] ?? [];
  const ordered = [
    ...priority.flatMap((key) => columns.filter((column) => column.key === key)),
    ...columns.filter((column) => !priority.includes(column.key)),
  ];
  // Keep record-level times when positions were observed at different times.
  const snapshotIndex = headers.findIndex((header) => header === "Snapshot (UTC)");
  const sameSnapshot =
    section === "inventory" &&
    rows[0]?.[snapshotIndex] &&
    rows[0][snapshotIndex] !== "Unknown" &&
    rows.every((row) => row[snapshotIndex] === rows[0]?.[snapshotIndex])
      ? rows[0][snapshotIndex]
      : undefined;
  const visibleColumns = ordered.filter(
    (column) =>
      !(sameSnapshot && column.key === "Snapshot (UTC)") &&
      !(
        section === "customer-service" &&
        column.key === "Status" &&
        rows.every((row) => row[1]?.toLowerCase() === "open")
      ),
  );
  return (
    <div className="min-w-0 space-y-3">
      <div>
        <h2 className="text-lg font-semibold">{heading}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{summary}</p>
      </div>
      <DataTable
        caption={heading}
        columns={visibleColumns}
        rows={records}
        stackOnMobile
        defaultSortLabel={defaultSortLabels[section]}
        pageSize={8}
      />
      {method.length > 0 && (
        <Disclosure summary="How this is calculated" variant="note">
          <p>{method.join(" ")}</p>
        </Disclosure>
      )}
    </div>
  );
}
