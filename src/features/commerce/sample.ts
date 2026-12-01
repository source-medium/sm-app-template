import { addDays, datesInRange, type ReportFilters } from "@/lib/filters";
import { sampleOrderRowsForDay } from "@/lib/sample/orders";
import { randomInt, seededRandom } from "@/lib/sample/random";
import { sampleHasSource, SAMPLE_STORE_SCALE } from "@/lib/sample/stores";
import { modules, type CommerceModule } from "./modules";

const PRODUCTS = [
  "Everyday Tote",
  "Canvas Weekender",
  "Linen Set",
  "Travel Pouch",
  "Market Bag",
  "Cotton Throw",
  "Field Backpack",
  "Packing Cubes",
];
const LOCATIONS = ["Brooklyn", "Austin", "Portland", "Chicago"];

function inventoryPositions(store: string, today: string) {
  const random = seededRandom(`inventory|${store}|${today}`);
  return LOCATIONS.flatMap((location, site) =>
    PRODUCTS.map((product, sku) => {
      const units = sku === 0 && site === 0 ? -2 : sku === site ? 0 : randomInt(random, 1, 12 + 40 * (site + 1));
      return [`SM-${1001 + sku}`, product, location, today + " 08:00 UTC", String(units)];
    }),
  ).sort((a, b) => Number(a[4]) - Number(b[4]));
}

// Starts and cancellations reconcile to the change in active subscriptions across adjacent days.
function subscriptions(date: string) {
  const day = Date.parse(date) / 86400000;
  const active = (n: number) =>
    Math.max(100, Math.round(1100 + (n - 20000) * 0.85 + 26 * Math.sin(n / 8) + 9 * Math.sin(n / 3)));
  const change = active(day) - active(day - 1);
  const cancellations = randomInt(seededRandom("subs|" + date), 6, 17) + Math.max(0, -change);
  return { active: active(day), starts: cancellations + change, cancellations };
}

function monthBefore(anchor: string, months: number) {
  const date = new Date(anchor + "T00:00:00Z");
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
}
function arrivals(store: string, date: string) {
  return Math.round(
    (24 +
      13 * Math.cos(((Date.parse(date) / 86400000) * 2 * Math.PI) / 7) +
      randomInt(seededRandom(store + date), 0, 14)) *
      (SAMPLE_STORE_SCALE.get(store) ?? 0),
  );
}

function sampleQueue(module: "customer-service" | "fulfillment", storeId: string, today: string): string[][] {
  if (module === "fulfillment")
    return Array.from({ length: 6 }, (_, n) => addDays(today, -n))
      .flatMap((date, n) =>
        sampleOrderRowsForDay(storeId, date).flatMap((order) => {
          if (order.source_system !== "shopify" || order.order_cancelled_at || !order.order_name) return [];
          const random = seededRandom("shipping|" + order.order_key);
          if (random() > Math.exp(-n / 1.6)) return [];
          const quantity = Number(order.order_cart_quantity);
          const remaining = randomInt(random, 1, quantity);
          return [
            [
              order.order_name,
              order.order_product_titles_csv ?? "Unknown",
              remaining < quantity ? "Partially fulfilled" : "Unfulfilled",
              String(remaining),
              String(n * 24 + randomInt(random, 0, 12)),
            ],
          ];
        }),
      )
      .sort((a, b) => Number(b[4]) - Number(a[4]));
  return Array.from({ length: 5 }, (_, n) => addDays(today, -n))
    .flatMap((date, n) => {
      const random = seededRandom("queue|" + storeId + date);
      return Array.from({ length: arrivals(storeId, date) }, (_, i) => {
        const age = n * 24 + randomInt(random, 0, 12);
        return random() < Math.exp(-age / 26)
          ? [
              `T-${date.replaceAll("-", "")}-${i + 1}`,
              "open",
              String(age),
              i % 5 === 0 ? "High" : "Normal",
              ["Customer care", "Returns"][i % 2] ?? "Unassigned",
            ]
          : null;
      }).filter((row): row is string[] => row !== null);
    })
    .sort((a, b) => Number(b[2]) - Number(a[2]));
}

export function sampleCommerceRows(module: CommerceModule, filters: ReportFilters, today: string): string[][] {
  const { storeId, range } = filters;
  if (!sampleHasSource(storeId, modules[module].table)) return [];
  const days = datesInRange(range)
    .filter((day) => day <= today)
    .reverse();
  switch (module) {
    case "service-age":
    case "fulfillment-age": {
      const shipping = module === "fulfillment-age";
      const queue = sampleQueue(shipping ? "fulfillment" : "customer-service", storeId, today);
      const bands = ["Under 1 day", "1–2 days", "2–3 days", "3+ days"];
      return bands.map((band, i) => [
        band,
        String(queue.filter((r) => Math.min(3, Math.floor(Number(r[shipping ? 4 : 2]) / 24)) === i).length),
        String(queue.length),
      ]);
    }
    case "fulfillment-history":
    case "support-history":
      return days.map((day) => {
        const queue = sampleQueue(module === "fulfillment-history" ? "fulfillment" : "customer-service", storeId, day);
        return [day, String(queue.length), day + " 08:00:00 UTC", ...(module === "support-history" ? ["1", "1"] : [])];
      });
    case "closed-tickets":
      return days.map((date) => [date, String(arrivals(storeId, addDays(date, -1)))]);
    case "subscriber-movement":
      return days.map((date) => {
        const d = subscriptions(date);
        return [
          date,
          // Sixty extra subscriptions belong to already active people in the sample.
          String(d.active - 60),
          String(Math.max(0, d.starts - 3)),
          "2",
          String(d.cancellations - 3),
          "2",
        ];
      });
    case "stock-cover": {
      const stock = inventoryPositions(storeId, today);
      const sales = new Map<string, number>();
      for (let i = 1; i <= 28; i++)
        for (const order of sampleOrderRowsForDay(storeId, addDays(today, -i))) {
          if (order.is_order_sm_valid === "true" && order.order_product_titles_csv)
            sales.set(
              order.order_product_titles_csv,
              (sales.get(order.order_product_titles_csv) ?? 0) + Number(order.order_cart_quantity),
            );
        }
      return PRODUCTS.map((product, i) => {
        const units = stock.filter((r) => r[1] === product).reduce((sum, r) => sum + Number(r[4]), 0);
        const sold = sales.get(product) ?? 0;
        return [
          product,
          "Variant-" + (1001 + i),
          String(units),
          String(sold),
          sold ? ((Math.max(0, units) * 28) / sold).toFixed(1) : "No recent sales",
        ];
      }).sort(
        (a, b) =>
          (Number.isFinite(Number(a[4])) ? Number(a[4]) : Infinity) -
          (Number.isFinite(Number(b[4])) ? Number(b[4]) : Infinity),
      );
    }
    case "renewal-stock": {
      if (!sampleHasSource(storeId, "dim_subscriptions") || !sampleHasSource(storeId, "obt_subscriptions")) return [];
      return sampleCommerceRows("stock-cover", filters, today)
        .map(([product = "Unknown", variant = "Unknown", available = "Unknown"], i) => {
          const due = 18 + i * 14;
          return [
            product,
            variant,
            String(due),
            available,
            available === "Unknown" ? "Unknown" : String(Math.max(0, due - Number(available))),
            addDays(today, 1 + i),
          ];
        })
        .sort((a, b) => Number(b[4]) - Number(a[4]))
        .concat([["Retired gift set", "Unknown", "5", "Unknown", "Unknown", addDays(today, 3)]]);
    }
    case "subscriber-cohorts":
      return Array.from({ length: 18 }, (_, i) => {
        const size = 94 + i * 7;
        return [
          monthBefore(today, i + 1),
          String(size),
          ...[1, 2, 3, 6, 12].map((age) =>
            age <= i ? (100 * Math.max(0.25, 0.94 - age * 0.048 + (i % 3) * 0.012)).toFixed(1) : "Unknown",
          ),
        ];
      });
    case "cancel-reasons": {
      const activeEnds = days.reduce((sum, d) => sum + subscriptions(d).cancellations - 2, 0);
      const surplus = Math.floor(activeEnds * 0.55);
      const price = Math.floor(activeEnds * 0.27);
      return activeEnds
        ? [
            ["Too much product", "Everyday Tote", "Canvas", "1 month", String(surplus)],
            ["Price", "Linen Set", "Natural", "2 months", String(price)],
            [
              "Reason unknown",
              "Travel Pouch",
              "Standard",
              "1 month",
              String(activeEnds - surplus - price + 2 * days.length),
            ],
          ].sort((a, b) => Number(b[4]) - Number(a[4]))
        : [];
    }
    case "mrr-exposure":
      return [["USD", String(subscriptions(today).active * 30), String(12 * 30), "2"]];
    case "collections": {
      if (!days.length) return [];
      const first = days.reduce((n, d) => n + subscriptions(d).starts, 0);
      const recurring = days.reduce((n, d) => n + Math.floor(subscriptions(d).active / 30), 0);
      return [
        ["USD", "first_order", String(first), String(first * 35)],
        ["USD", "recurring", String(recurring), String(recurring * 30)],
      ];
    }
    case "billing-queue":
      return [
        ["Failed", "CH-302", addDays(today, -1), "USD", "48", "Card declined", addDays(today, 1) + " 10:00 UTC"],
        ["Scheduled", "CH-310", addDays(today, 2), "USD", "35", "—", "—"],
      ];
    case "first-renewal":
      return Array.from({ length: 8 }, (_, i) => {
        const eligible = 120 + i * 4,
          renewed = Math.round(eligible * (0.79 + (i % 3) * 0.04));
        return [monthBefore(today, i + 4), String(eligible), String(renewed), ((100 * renewed) / eligible).toFixed(1)];
      });
    case "cohort-value":
      return Array.from({ length: 8 }, (_, i) => [
        monthBefore(today, i + 4),
        "USD",
        String(120 + i * 4),
        (90 + (i % 4) * 8.5).toFixed(2),
      ]);
    case "service-quality": {
      if (!days.length) return [];
      const closed = days.reduce((sum, d) => sum + arrivals(storeId, addDays(d, -1)), 0),
        email = Math.floor(closed * 0.65);
      return [
        ["Gorgias", "Care", "email", String(email), "12.3", "4.6", String(Math.floor(email * 0.24))],
        [
          "Gorgias",
          "Returns",
          "chat",
          String(closed - email),
          "2.1",
          "4.3",
          String(Math.floor((closed - email) * 0.3)),
        ],
      ];
    }
    case "first-reply": {
      if (!days.length) return [];
      const opened = days.reduce((sum, d) => sum + arrivals(storeId, d), 0),
        email = Math.floor(opened * 0.65);
      return [
        ["email", String(email), String(Math.floor(email * 0.9)), "2.4"],
        ["chat", String(opened - email), String(Math.floor((opened - email) * 0.95)), "0.2"],
      ];
    }
    case "model-comparison": {
      if (!days.length) return [];
      const credited = sampleCommerceRows("attribution", filters, today).filter(
        (r) => !["No signals", "Conflicting primary channels", "No primary channel"].includes(r[0] ?? ""),
      );
      const moved = Math.floor(Number(credited[0]?.[1] ?? 0) * 0.2);
      return credited.map(([label = "Unknown", n = "0"], i) => [
        label,
        n,
        String(Number(n) + (credited.length > 1 ? (i === 0 ? -moved : i === 1 ? moved : 0) : 0)),
      ]);
    }
    case "shipping-speed": {
      const weeks = new Map<string, number>();
      for (const day of days) {
        const start = addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
        const n = sampleOrderRowsForDay(storeId, day).filter(
          (o) => o.source_system === "shopify" && o.is_order_sm_valid === "true",
        ).length;
        weeks.set(start, (weeks.get(start) ?? 0) + n);
      }
      return [...weeks].map(([week, n]) => {
        const timing = seededRandom("shipping-time|" + storeId + week);
        const shipped = Math.floor(n * 0.86),
          delivered = Math.floor(n * 0.65);
        return [
          week,
          String(n),
          String(shipped),
          shipped ? (10 + timing() * 6).toFixed(1) : "Unknown",
          String(delivered),
          delivered ? (34 + timing() * 12).toFixed(1) : "Unknown",
        ];
      });
    }
    case "subscriptions":
      return days.map((date) => {
        const day = subscriptions(date);
        return [date, String(day.active), String(day.starts), String(day.cancellations - 2), "2"];
      });
    case "subscription-list":
      return days
        .flatMap((date) =>
          Array.from({ length: subscriptions(date).starts }, (_, i) => [
            `SUB-${date.replaceAll("-", "")}-${i + 1}`,
            "active",
            `${date} ${String(18 - Math.floor(i / 3)).padStart(2, "0")}:00 UTC`,
          ]),
        )
        .slice(0, 100);
    case "inventory":
      return inventoryPositions(storeId, today);
    case "inventory-totals": {
      const positions = inventoryPositions(storeId, today);
      return [
        [
          String(positions.reduce((n, p) => n + Number(p[4]), 0)),
          String(positions.filter((p) => Number(p[4]) <= 0).length),
          String(positions.length),
          today + " 08:00 UTC",
        ],
      ];
    }
    case "inventory-locations": {
      const positions = inventoryPositions(storeId, today);
      return LOCATIONS.map((site) => [
        site,
        String(positions.filter((p) => p[2] === site).reduce((n, p) => n + Number(p[4]), 0)),
      ]).sort((a, b) => Number(b[1]) - Number(a[1]));
    }
    case "ticket-arrivals":
      return days.map((date) => [date, String(arrivals(storeId, date))]);
    case "attribution": {
      const channels = new Map<string, number>();
      for (const date of days)
        for (const order of sampleOrderRowsForDay(storeId, date)) {
          if (order.is_order_sm_valid !== "true") continue;
          const chance = seededRandom("attribution|" + order.order_key)();
          const channel =
            chance < 0.06
              ? "No signals"
              : chance < 0.09
                ? "Conflicting primary channels"
                : (order.sm_sub_channel ?? "No primary channel");
          channels.set(channel, (channels.get(channel) ?? 0) + 1);
        }
      return [...channels].sort((a, b) => b[1] - a[1]).map(([channel, count]) => [channel, String(count)]);
    }
    case "customer-service":
    case "fulfillment":
      return sampleQueue(module, storeId, today).slice(0, 100);
  }
}
