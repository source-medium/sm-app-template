import { decimalToNumber, ratio } from "@/lib/data/decimal";
import { toChartNumber } from "@/lib/data/decode";
import type { BusinessField, BusinessRecord, PlatformRecord } from "./rows";

/** Ratios are recomputed from full bucket sums, never averaged across dates or platforms. */
export function businessRatios(row: BusinessRecord) {
  const { standard } = row;
  const inputs = (...fields: BusinessField[]) =>
    standard && fields.some((field) => standard.fields.includes(field)) ? standard.row : row;
  const average = inputs("average", "revenue", "orders");
  const mer = inputs("mer", "revenue", "spend");
  const share = inputs("revenue", "spend");
  const cpo = inputs("spend", "orders");
  const cps = inputs("spend", "sessions");
  return {
    average: row.average !== undefined ? row.average : ratio(decimalToNumber(average.revenue), average.orders),
    mer: row.mer !== undefined ? row.mer : ratio(decimalToNumber(mer.revenue), decimalToNumber(mer.spend)),
    cpo: ratio(decimalToNumber(cpo.spend), cpo.orders),
    cps: ratio(decimalToNumber(cps.spend), cps.sessions === null ? null : toChartNumber(cps.sessions)),
    spend_share: ratio(decimalToNumber(share.spend), decimalToNumber(share.revenue)),
    first_average: ratio(decimalToNumber(row.first_revenue), row.first_orders),
    repeat_average: ratio(decimalToNumber(row.repeat_revenue), row.repeat_orders),
    // Repeat revenue is part of standard net revenue, so a workspace's net revenue is not its whole.
    repeat_share: ratio(decimalToNumber(row.repeat_revenue), decimalToNumber((standard?.row ?? row).revenue)),
  };
}
export function platformRatios(row: PlatformRecord) {
  const spend = decimalToNumber(row.spend);
  const clicks = row.clicks === null ? null : toChartNumber(row.clicks);
  const impressions = row.impressions === null ? null : toChartNumber(row.impressions);
  const deliveredSpend = decimalToNumber(row.delivered_spend);
  const cpm = ratio(deliveredSpend, impressions);
  return {
    ctr: ratio(clicks, impressions),
    cpm: cpm === null ? null : cpm * 1000,
    cpc: ratio(deliveredSpend, clicks),
    cvr: ratio(row.delivered_conversions, clicks),
    roas: ratio(row.revenue, spend),
    average: ratio(row.revenue, row.conversions),
    cpo: ratio(spend, row.conversions),
  };
}
