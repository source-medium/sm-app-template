import "server-only";
import { requireViewer } from "@/lib/auth/require-viewer";
import type { ReportFilters } from "@/lib/filters";
import { modules, type CommerceModule } from "./modules";

// Preserve an open record with an unknown age when its source timestamp is missing or in the future.
function ageHours(createdAt: string) {
  return `IF(${createdAt} <= CURRENT_TIMESTAMP(), TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), ${createdAt}, HOUR), NULL)`;
}
function queueAgeBands(table: string, createdAt: string, isOpen: string) {
  return `WITH queue AS (
  SELECT ${ageHours(createdAt)} AS age_hours FROM ${table} WHERE sm_store_id = @store_id AND ${isOpen}
)
SELECT CASE WHEN age_hours IS NULL THEN 'Age unknown' WHEN age_hours < 24 THEN 'Under 1 day'
  WHEN age_hours < 48 THEN '1–2 days' WHEN age_hours < 72 THEN '2–3 days' ELSE '3+ days' END AS age_band,
  COUNT(*) AS queue_records, SUM(COUNT(*)) OVER () AS backlog_total
FROM queue GROUP BY age_band ORDER BY MIN(age_hours) NULLS LAST`;
}
const openOrder =
  "order_fulfillment_status IN ('unfulfilled', 'partial') AND (fulfillable_quantity > 0 OR fulfillable_quantity IS NULL)";
const openTicket = "LOWER(ticket_status) = 'open'";
// Subscription dates use the producer's business calendar. Older deliveries can have an invalid zone.
const subscriptionToday = "COALESCE(SAFE.DATE(CURRENT_TIMESTAMP(), reporting_timezone), CURRENT_DATE(@zone))";

export async function queryCommerceRows(module: CommerceModule, filters: ReportFilters, timeZone: string) {
  const access = await requireViewer({ live: true, storeId: filters.storeId });
  const report = modules[module];
  const table = access.warehouse.table(report.table);
  const eligibleInventory = `WITH positions AS (
  SELECT *, COUNTIF(inventory_location_type != 'unknown') OVER (PARTITION BY sm_store_id, source_system) AS classified_positions
  FROM ${access.warehouse.table("obt_inventory_positions")} WHERE sm_store_id = @store_id
)
SELECT *
FROM positions
WHERE IF(classified_positions > 0, is_inventory_default_total_eligible, is_inventory_quantity_eligible)`;
  const statements = {
    "subscriber-movement": `SELECT date AS day, SUM(subscribers_active) AS active_people, SUM(subscribers_first_time) AS first_time_people,
  SUM(subscribers_returning) AS returning_people, SUM(churn_active) AS active_losses, SUM(churn_passive) AS passive_losses
FROM ${access.warehouse.table("rpt_subscriptions_performance_daily")} WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to GROUP BY day ORDER BY day DESC`,
    "subscriber-cohorts": `SELECT cohort_month AS signup_month, SUM(IF(months_since_signup=0, cohort_size, NULL)) AS people,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=1, retained_subscribers, NULL)), SUM(IF(months_since_signup=1, cohort_size, NULL))), 1) AS month_1,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=2, retained_subscribers, NULL)), SUM(IF(months_since_signup=2, cohort_size, NULL))), 1) AS month_2,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=3, retained_subscribers, NULL)), SUM(IF(months_since_signup=3, cohort_size, NULL))), 1) AS month_3,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=6, retained_subscribers, NULL)), SUM(IF(months_since_signup=6, cohort_size, NULL))), 1) AS month_6,
  ROUND(100 * SAFE_DIVIDE(SUM(IF(months_since_signup=12, retained_subscribers, NULL)), SUM(IF(months_since_signup=12, cohort_size, NULL))), 1) AS month_12
FROM ${access.warehouse.table("rpt_subscription_signup_cohort_retention")} WHERE sm_store_id = @store_id
 AND cohort_month >= DATE_SUB(DATE_TRUNC(${subscriptionToday}, MONTH), INTERVAL 18 MONTH)
 AND DATE_ADD(cohort_month, INTERVAL months_since_signup MONTH) < DATE_TRUNC(${subscriptionToday}, MONTH)
GROUP BY signup_month ORDER BY signup_month DESC`,
    "cancel-reasons": `SELECT COALESCE(NULLIF(TRIM(cancellation_reason), ''), 'Reason unknown') AS reason, COALESCE(product_title,'Unknown') AS product, COALESCE(CAST(variant_id AS STRING),'Unknown') AS variant,
 COALESCE(CONCAT(CAST(order_interval_frequency AS STRING), ' ',order_interval_unit),'Unknown') AS cadence, COUNT(*) AS ended
FROM ${access.warehouse.table("obt_subscriptions")} WHERE sm_store_id = @store_id AND subscription_cancelled_date BETWEEN @from AND @to AND subscription_cancelled_date IS NOT NULL GROUP BY reason,product,variant,cadence
ORDER BY ended DESC, reason, product, variant, cadence LIMIT 100`,
    "mrr-exposure": `SELECT subscription_currency_code AS currency,
 IF(COUNTIF(is_active AND NOT is_bundle_component AND subscription_mrr IS NULL) = 0,
     SUM(IF(is_active AND NOT is_bundle_component, subscription_mrr, NULL)), NULL) AS monthly_run_rate,
 CASE WHEN COUNTIF(is_active AND NOT is_bundle_component AND COALESCE(LOWER(platform),'') NOT IN ('recharge','skio'))>0 THEN NULL
     WHEN COUNTIF(is_dunning AND NOT is_bundle_component AND subscription_mrr IS NULL)>0 THEN NULL
     WHEN COUNTIF(is_dunning AND NOT is_bundle_component)=0 THEN 0
     ELSE SUM(IF(is_dunning AND NOT is_bundle_component,subscription_mrr,NULL)) END AS at_risk_mrr,
 COUNTIF(is_bundle_component AND (is_active OR is_dunning)) AS excluded_bundles
FROM ${access.warehouse.table("dim_subscriptions")} WHERE sm_store_id = @store_id AND subscription_currency_code IS NOT NULL GROUP BY currency ORDER BY currency`,
    collections: `SELECT charge_currency_code AS currency, charge_sequence AS billing_type, COUNT(*) AS settlements, SUM(charge_net_amount) AS collected
FROM ${access.warehouse.table("obt_subscription_charges")} WHERE sm_store_id = @store_id AND charge_process_date BETWEEN @from AND @to AND is_settled_charge AND charge_currency_code IS NOT NULL
GROUP BY currency,billing_type ORDER BY currency,billing_type`,
    "billing-queue": `SELECT IF(is_failed,'Failed','Scheduled') AS billing_state,charge_id AS charge,charge_scheduled_date AS due, charge_currency_code AS currency,
 charge_amount AS amount_due, charge_error_type AS failure, CAST(charge_retry_at AS STRING) AS retry
FROM ${access.warehouse.table("obt_subscription_charges")} WHERE sm_store_id = @store_id AND (is_failed OR (LOWER(charge_status)='queued' AND charge_scheduled_date BETWEEN ${subscriptionToday} AND DATE_ADD(${subscriptionToday}, INTERVAL 29 DAY)))
ORDER BY is_failed DESC, charge_scheduled_date, charge_id LIMIT 100`,
    "first-renewal": `WITH paid AS (
 SELECT sm_store_id, subscriber_id, charge_sequence, charge_process_date AS paid_day, ${subscriptionToday} AS observed_day,
 ROW_NUMBER() OVER(PARTITION BY sm_store_id,subscriber_id ORDER BY charge_processed_at,charge_id) AS seq
 FROM ${access.warehouse.table("obt_subscription_charges")} WHERE sm_store_id = @store_id AND is_settled_charge AND charge_net_amount > 0 AND subscriber_id IS NOT NULL AND charge_processed_at IS NOT NULL AND charge_process_date IS NOT NULL
), firsts AS (
 SELECT sm_store_id, subscriber_id, paid_day FROM paid WHERE seq=1 AND DATE_ADD(LAST_DAY(paid_day),INTERVAL 90 DAY) < observed_day
), outcome AS (
 SELECT f.sm_store_id,f.subscriber_id,f.paid_day, COUNTIF(p.seq>1 AND LOWER(p.charge_sequence)='recurring')>0 AS renewed
 FROM firsts f LEFT JOIN paid p ON f.sm_store_id=p.sm_store_id AND f.subscriber_id=p.subscriber_id AND p.paid_day BETWEEN f.paid_day AND DATE_ADD(f.paid_day, INTERVAL 90 DAY)
 GROUP BY f.sm_store_id,f.subscriber_id,f.paid_day
)
SELECT DATE_TRUNC(paid_day,MONTH) AS signup_month, COUNT(*) AS eligible_people, COUNTIF(renewed) AS renewed_people,
 ROUND(100*SAFE_DIVIDE(COUNTIF(renewed),COUNT(*)),1) AS renewal_pct FROM outcome GROUP BY signup_month ORDER BY signup_month DESC LIMIT 24`,
    "cohort-value": `WITH collected AS (SELECT sm_store_id,subscriber_id,charge_process_date,charge_currency_code,charge_net_amount FROM ${access.warehouse.table("obt_subscription_charges")} WHERE sm_store_id = @store_id AND is_settled_charge AND charge_currency_code IS NOT NULL),
members AS (SELECT sm_store_id,subscriber_id,MIN(subscription_created_date) AS signup_day, DATE_TRUNC(MIN(subscription_created_date),MONTH) AS subscriber_cohort_month FROM ${access.warehouse.table("obt_subscriptions")}
 WHERE sm_store_id = @store_id AND subscriber_id IS NOT NULL AND LOWER(platform) = 'recharge' GROUP BY sm_store_id,subscriber_id HAVING DATE_ADD(LAST_DAY(MIN(subscription_created_date)), INTERVAL 90 DAY)<MIN(${subscriptionToday})),
sizes AS (SELECT sm_store_id,subscriber_cohort_month,COUNT(*) AS people FROM members GROUP BY 1,2)
SELECT m.subscriber_cohort_month AS signup_month,c.charge_currency_code AS currency, s.people,
 ROUND(SAFE_DIVIDE(SUM(c.charge_net_amount),s.people),2) AS value_per_person
FROM collected c JOIN members m USING(sm_store_id,subscriber_id) JOIN sizes s USING(sm_store_id,subscriber_cohort_month)
WHERE c.charge_process_date BETWEEN m.signup_day AND DATE_ADD(m.signup_day,INTERVAL 89 DAY)
GROUP BY m.sm_store_id,signup_month,currency,s.people ORDER BY signup_month DESC,currency LIMIT 100`,
    "stock-cover": `WITH stock AS (SELECT sm_store_id,sm_product_variant_key,MAX(product_title) AS product,SUM(inventory_quantity_available) AS available_units
 FROM (${eligibleInventory}) WHERE sm_product_variant_key IS NOT NULL GROUP BY 1,2),
sales AS (SELECT l.sm_store_id,l.sm_product_variant_key,SUM(l.order_line_quantity) AS sold_units
 FROM ${access.warehouse.table("obt_order_lines")} l JOIN stock USING(sm_store_id,sm_product_variant_key) WHERE l.sm_store_id = @store_id AND l.is_order_sm_valid
 AND DATE(l.order_processed_at_local_datetime) BETWEEN DATE_SUB(CURRENT_DATE(@zone), INTERVAL 28 DAY) AND DATE_SUB(CURRENT_DATE(@zone), INTERVAL 1 DAY)
 GROUP BY 1,2)
SELECT product,sm_product_variant_key AS variant_key,available_units,COALESCE(sold_units,0) AS sold_units,
 ROUND(SAFE_DIVIDE(GREATEST(available_units, 0)*28,IF(sold_units>0,sold_units,NULL)),1) AS cover_days
FROM stock LEFT JOIN sales USING(sm_store_id,sm_product_variant_key) ORDER BY cover_days ASC NULLS LAST,product,variant_key LIMIT 100`,
    "renewal-stock": `WITH upcoming AS (
 SELECT sm_store_id,subscription_id,platform,subscription_next_charge_scheduled_date,subscription_quantity
 FROM ${access.warehouse.table("dim_subscriptions")} WHERE sm_store_id = @store_id AND is_active AND subscription_quantity>0 AND subscription_next_charge_scheduled_date BETWEEN ${subscriptionToday} AND DATE_ADD(${subscriptionToday}, INTERVAL 29 DAY)
), demand AS (
 SELECT u.sm_store_id,s.sm_product_variant_key,COALESCE(s.product_title,'Unmatched subscription product') AS product,
 SUM(u.subscription_quantity) AS due_units, MIN(u.subscription_next_charge_scheduled_date) AS next_due
 FROM upcoming u LEFT JOIN (SELECT sm_store_id, subscription_id, platform, sm_product_variant_key, product_title FROM ${access.warehouse.table("obt_subscriptions")} WHERE sm_store_id = @store_id) s USING(sm_store_id,platform,subscription_id)
 GROUP BY 1,2,3
), stock AS (
 SELECT sm_store_id,sm_product_variant_key,SUM(inventory_quantity_available) AS available_units FROM (${eligibleInventory}) WHERE sm_product_variant_key IS NOT NULL GROUP BY 1,2
), variants AS (
 SELECT sm_store_id,sm_product_variant_key,MAX(product) AS product,SUM(due_units) AS due_units, MIN(next_due) AS next_due FROM demand AS d GROUP BY sm_store_id, sm_product_variant_key, IF(sm_product_variant_key IS NULL, d.product, NULL)
)
SELECT product,sm_product_variant_key AS variant_key,due_units,available_units,GREATEST(due_units-available_units,0) AS short_units,next_due
FROM variants LEFT JOIN stock USING(sm_store_id,sm_product_variant_key)
ORDER BY short_units DESC NULLS LAST,next_due,variant_key LIMIT 100`,
    "service-quality": `SELECT source_system, COALESCE(ticket_assignee_team_name,'Unassigned') AS team, COALESCE(ticket_communication_channel,'Unknown') AS channel, COUNT(*) AS closed_count,
 ROUND(APPROX_QUANTILES(IF(LOWER(ticket_status) = 'closed' AND ticket_closed_at >= ticket_created_at, TIMESTAMP_DIFF(ticket_closed_at,ticket_created_at,SECOND)/3600.0, NULL),100)[SAFE_OFFSET(50)],1) AS resolution_hours,
 ROUND(AVG(SAFE_CAST(ticket_csat_score AS FLOAT64)),2) AS csat, COUNT(SAFE_CAST(ticket_csat_score AS FLOAT64)) AS responses
FROM ${access.warehouse.table("obt_customer_support_tickets")} WHERE sm_store_id = @store_id AND DATE(ticket_closed_at_local_datetime) BETWEEN @from AND @to AND ticket_closed_at_local_datetime IS NOT NULL GROUP BY source_system,team,channel ORDER BY closed_count DESC,source_system,team,channel LIMIT 100`,
    "closed-tickets": `SELECT DATE(ticket_closed_at_local_datetime) AS day, COUNT(DISTINCT sm_ticket_key) AS closed_count
FROM ${access.warehouse.table("obt_customer_support_tickets")} WHERE sm_store_id = @store_id AND DATE(ticket_closed_at_local_datetime) BETWEEN @from AND @to AND ticket_closed_at_local_datetime IS NOT NULL GROUP BY day ORDER BY day DESC`,
    "first-reply": `WITH opened AS (SELECT sm_store_id,sm_ticket_key,ticket_created_at,ticket_communication_channel FROM ${access.warehouse.table("obt_customer_support_tickets")} WHERE sm_store_id = @store_id AND DATE(ticket_created_at_local_datetime) BETWEEN @from AND @to AND is_ticket_from_agent IS FALSE),
replies AS (SELECT t.sm_store_id,t.sm_ticket_key,t.ticket_communication_channel, t.ticket_created_at,MIN(m.message_sent_at) AS first_reply
FROM opened t LEFT JOIN ${access.warehouse.table("obt_customer_support_ticket_messages")} m ON t.sm_store_id=m.sm_store_id AND t.sm_ticket_key=m.sm_ticket_key
 AND m.sm_store_id = @store_id AND m.is_message_from_agent AND m.is_message_public AND m.message_sent_at>=t.ticket_created_at GROUP BY 1,2,3,4)
SELECT COALESCE(ticket_communication_channel,'Unknown') AS channel,COUNT(*) AS opened_count,COUNT(first_reply) AS replied_count,
 ROUND(APPROX_QUANTILES(TIMESTAMP_DIFF(first_reply,ticket_created_at,SECOND)/3600,100)[SAFE_OFFSET(50)],1) AS first_reply_hours
FROM replies GROUP BY channel ORDER BY opened_count DESC,channel`,
    "model-comparison": `WITH channels AS (
SELECT COALESCE(dimension_value.marketing_channel,'Unknown') AS channel,
 SUM(first_touch_conversion_impact.marketing_channel) AS first_credit, SUM(last_touch_conversion_impact.marketing_channel) AS last_credit
FROM ${access.warehouse.table("obt_purchase_journeys_with_mta_models")} WHERE sm_store_id = @store_id AND DATE(purchase_local_datetime) BETWEEN @from AND @to
GROUP BY channel HAVING first_credit>0 OR last_credit>0
), ranked AS (
 SELECT *, ROW_NUMBER() OVER(ORDER BY COALESCE(first_credit,0)+COALESCE(last_credit,0) DESC, channel) AS channel_rank, COUNT(*) OVER() AS channel_count FROM channels
)
SELECT IF(channel_count > 100 AND channel_rank > 99,'Other channels',channel) AS channel,
 SUM(first_credit) AS first_credit,SUM(last_credit) AS last_credit
FROM ranked GROUP BY 1 ORDER BY MIN(channel_rank)`,
    "fulfillment-history": `SELECT snapshot_date, SUM(open_count) AS open_count, CAST(MAX(observed_at) AS STRING) AS observed_utc
FROM ${table} WHERE sm_store_id = @store_id AND snapshot_date BETWEEN @from AND @to GROUP BY snapshot_date ORDER BY snapshot_date DESC`,
    "support-history": `WITH observations AS (
 SELECT snapshot_date,source_system,open_count,observed_at,COUNT(DISTINCT source_system) OVER () AS period_desks
 FROM ${table} WHERE sm_store_id = @store_id AND snapshot_date BETWEEN @from AND @to
)
SELECT snapshot_date,IF(COUNT(DISTINCT source_system)=MAX(period_desks),SUM(open_count),NULL) AS open_count,
 CAST(MAX(observed_at) AS STRING) AS observed_utc,COUNT(DISTINCT source_system) AS observed_desks,MAX(period_desks) AS period_desks
FROM observations GROUP BY snapshot_date ORDER BY snapshot_date DESC`,
    "shipping-speed": `SELECT DATE_TRUNC(DATE(order_created_at,@zone), WEEK(MONDAY)) AS created_week,COUNT(*) AS eligible_orders,
 COUNTIF(first_fulfilled_at>=order_created_at) AS observed_ships,
 ROUND(APPROX_QUANTILES(IF(first_fulfilled_at>=order_created_at,TIMESTAMP_DIFF(first_fulfilled_at,order_created_at,MINUTE)/60,NULL),100)[SAFE_OFFSET(50)],1) AS fulfill_hours,
 COUNTIF(first_delivered_at>=first_in_transit_at) AS observed_deliveries,
 ROUND(APPROX_QUANTILES(IF(first_delivered_at>=first_in_transit_at,TIMESTAMP_DIFF(first_delivered_at,first_in_transit_at,MINUTE)/60,NULL),100)[SAFE_OFFSET(50)],1) AS transit_hours
FROM ${access.warehouse.table("rpt_shopify_order_fulfillment")} WHERE sm_store_id = @store_id AND DATE(order_created_at, @zone) BETWEEN @from AND @to GROUP BY created_week ORDER BY created_week DESC`,
    "fulfillment-age": queueAgeBands(table, "order_created_at", openOrder),
    "service-age": queueAgeBands(table, "ticket_created_at", openTicket),
    "ticket-arrivals": `SELECT DATE(ticket_created_at_local_datetime) AS day, COUNT(DISTINCT sm_ticket_key) AS tickets_received FROM ${table} WHERE sm_store_id = @store_id AND DATE(ticket_created_at_local_datetime) BETWEEN @from AND @to GROUP BY day ORDER BY day DESC`,
    "subscription-list": `SELECT subscription_id, subscription_status, CAST(subscription_created_at AS STRING) AS created_utc FROM ${table} WHERE sm_store_id = @store_id AND DATE(subscription_created_at, @zone) BETWEEN @from AND @to ORDER BY subscription_created_at DESC, subscription_id LIMIT 100`,
    subscriptions: `SELECT date, SUM(subscriptions_active) AS active, SUM(subscriptions_new) AS starts, SUM(subscriptions_cancelled) AS cancellations, SUM(subscriptions_cancelled_passive) AS passive
FROM ${table}
WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to
GROUP BY date ORDER BY date DESC`,
    fulfillment: `SELECT COALESCE(NULLIF(order_name, ''), order_id) AS order_reference,
  order_product_titles_csv,
  IF(order_fulfillment_status = 'partial', 'Partially fulfilled', 'Unfulfilled') AS fulfillment_status,
  fulfillable_quantity, ${ageHours("order_created_at")} AS age_hours
FROM ${table}
WHERE sm_store_id = @store_id
  AND ${openOrder}
ORDER BY order_created_at ASC NULLS LAST, order_id
LIMIT 100`,
    inventory: `SELECT sku, product_title, inventory_location_name, CAST(inventory_snapshot_at AS STRING) AS snapshot_utc, inventory_quantity_available
FROM (${eligibleInventory})
ORDER BY inventory_quantity_available ASC NULLS LAST, sm_inventory_position_key LIMIT 100`,
    "inventory-locations": `SELECT inventory_location_name, SUM(inventory_quantity_available) AS available_units FROM (${eligibleInventory}) GROUP BY inventory_location_name ORDER BY available_units DESC, inventory_location_name LIMIT 100`,
    "inventory-totals": `SELECT SUM(inventory_quantity_available) AS available_units, COUNTIF(inventory_quantity_available <= 0) AS out_of_stock_positions, COUNT(*) AS eligible_positions,
 FORMAT_TIMESTAMP('%Y-%m-%d %H:%M UTC', MAX(inventory_snapshot_at), 'UTC') AS snapshot_utc
FROM (${eligibleInventory}) HAVING COUNT(*) > 0`,
    "customer-service": `SELECT sm_ticket_key, ticket_status, ${ageHours("ticket_created_at")} AS age_hours, ticket_priority, ticket_assignee_full_name
FROM ${table}
WHERE sm_store_id = @store_id AND ${openTicket}
ORDER BY ticket_created_at ASC NULLS LAST, sm_ticket_key
LIMIT 100`,
    attribution: `WITH eligible AS (
 SELECT DISTINCT sm_store_id, sm_order_key FROM ${access.warehouse.table("obt_orders")} WHERE sm_store_id = @store_id AND DATE(order_processed_at_local_datetime) BETWEEN @from AND @to AND is_order_sm_valid AND sm_order_key IS NOT NULL
), assignments AS (
 SELECT o.sm_store_id,o.sm_order_key,
 CASE WHEN COUNT(s.sm_order_key)=0 THEN 'No signals'
      WHEN COUNT(DISTINCT IF(s.sm_utm_final_source_priority=1,s.sm_marketing_channel,NULL))>1 THEN 'Conflicting primary channels'
      ELSE COALESCE(MAX(IF(s.sm_utm_final_source_priority=1,s.sm_marketing_channel,NULL)), 'No primary channel') END AS marketing_channel
 FROM eligible o LEFT JOIN ${access.warehouse.table("fct_order_attribution_signals")} s ON s.sm_store_id = @store_id AND o.sm_store_id=s.sm_store_id AND o.sm_order_key=s.sm_order_key
 GROUP BY o.sm_store_id,o.sm_order_key
), channels AS (
 SELECT marketing_channel,COUNT(*) AS attributed_orders FROM assignments GROUP BY marketing_channel
), ranked AS (
 SELECT *, ROW_NUMBER() OVER(PARTITION BY marketing_channel IN ('No signals','No primary channel','Conflicting primary channels') ORDER BY attributed_orders DESC,marketing_channel) AS channel_rank FROM channels
)
SELECT IF(channel_rank>95,'Other assigned channels',marketing_channel) AS marketing_channel, SUM(attributed_orders) AS attributed_orders,
 SAFE_DIVIDE(SUM(attributed_orders),SUM(SUM(attributed_orders)) OVER ()) AS share_of_orders_shown
FROM ranked GROUP BY 1 ORDER BY attributed_orders DESC,marketing_channel`,
  };
  const result = await access.warehouse.query({
    name: module.replaceAll("-", "_"),
    sql: statements[module],
    params: [
      { name: "store_id", type: "STRING", value: filters.storeId },
      ...(statements[module].includes("@zone") ? [{ name: "zone", type: "STRING" as const, value: timeZone }] : []),
      ...(report.date
        ? [
            { name: "from", type: "DATE" as const, value: filters.range.from },
            { name: "to", type: "DATE" as const, value: filters.range.to },
          ]
        : []),
    ],
    maxRows:
      module === "subscriptions" ||
      module === "ticket-arrivals" ||
      module === "closed-tickets" ||
      module === "fulfillment-history" ||
      module === "support-history" ||
      module === "subscriber-movement"
        ? 1000
        : 100,
  });
  return result.rows.map((row) =>
    result.fields.map((field) => (row[field.name] == null ? "Unknown" : String(row[field.name]))),
  );
}
