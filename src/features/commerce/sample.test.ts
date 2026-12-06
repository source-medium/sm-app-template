import { expect, it } from "vitest";
import { SAMPLE_STORES } from "@/lib/sample/stores";
import { LIST_ROWS, modules, type CommerceModule } from "./modules";
import { sampleCommerceRows } from "./sample";
const today = "2026-11-28";
const filters = { storeId: "sample-store-a", range: { from: "2026-11-01", to: today } };

it("reconciles active subscriptions and keeps overlapping dates stable", () => {
  const days = sampleCommerceRows("subscriptions", filters, today);
  expect(days).toHaveLength(28);
  const people = sampleCommerceRows("subscriber-movement", filters, today);
  expect(people.map((row) => row[0])).toEqual(days.map((row) => row[0]));
  people.forEach((row, i) => {
    expect(Number(row[1])).toBeLessThanOrEqual(Number(days[i]?.[1]));
    const previous = people[i + 1];
    if (previous)
      expect(Number(row[1]) - Number(previous[1])).toBe(
        Number(row[2]) + Number(row[3]) - Number(row[4]) - Number(row[5]),
      );
  });
  for (let i = 0; i < days.length - 1; i++) {
    const current = days[i] ?? [],
      previous = days[i + 1] ?? [];
    expect(Number(current[1]) - Number(previous[1])).toBe(Number(current[2]) - Number(current[3]) - Number(current[4]));
  }
  expect(sampleCommerceRows("subscriptions", { ...filters, range: { from: today, to: today } }, today)).toEqual(
    days.slice(0, 1),
  );
  expect(sampleCommerceRows("subscriptions", { ...filters, storeId: "sample-store-b" }, today)).toEqual([]);
});
it("ties stock totals and location bars to the position list", () => {
  const rows = sampleCommerceRows("inventory", filters, today);
  const [[units, zero, positions] = []] = sampleCommerceRows("inventory-totals", filters, today);
  expect(Number(positions)).toBe(rows.length);
  expect(rows.some((r) => Number(r[4]) < 0)).toBe(true);
  expect(Number(zero)).toBe(rows.filter((r) => Number(r[4]) <= 0).length);
  expect(Number(units)).toBe(
    sampleCommerceRows("inventory-locations", filters, today).reduce((n, r) => n + Number(r[1]), 0),
  );
});
it("keeps the sample queues, billing totals and close-time gaps consistent across sections", () => {
  const bands = sampleCommerceRows("fulfillment-age", filters, today);
  const queue = sampleCommerceRows("fulfillment", filters, today);
  // A few orders stay open for weeks, as in a real queue.
  expect(bands.some(([band]) => ["7–30 days", "30–90 days", "90+ days"].includes(band ?? ""))).toBe(true);
  expect(bands.reduce((n, row) => n + Number(row[1]), 0)).toBe(Number(bands[0]?.[2]));
  expect(new Set([...bands.map((row) => row[3]), ...queue.map((row) => row[5])])).toEqual(
    new Set([today + " 07:45:00 UTC"]),
  );
  const history = sampleCommerceRows("fulfillment-history", { ...filters, range: { from: today, to: today } }, today);
  expect(history[0]?.[1]).toBe(bands[0]?.[2]);

  const billing = sampleCommerceRows("billing-queue", filters, today);
  for (const state of ["Failed", "Scheduled"]) {
    const rows = billing.filter((row) => row[0] === state);
    expect(rows.length).toBeLessThanOrEqual(50);
    expect(Number(rows[0]?.[7])).toBeGreaterThanOrEqual(rows.length);
    if (rows.length === Number(rows[0]?.[7]))
      expect(rows[0]?.[8]).toBe("USD:" + rows.reduce((n, row) => n + Number(row[4]), 0));
  }
  expect(billing.filter((row) => row[0] === "Scheduled")).toHaveLength(50);

  const closed = sampleCommerceRows("closed-tickets", filters, today);
  const quality = sampleCommerceRows("service-quality", filters, today);
  expect(new Set([...closed.map((row) => row[2]), ...quality.map((row) => row[10])]).size).toBe(1);
  expect(quality.every((row) => row.length === 11)).toBe(true);
});

it("keeps every sample list within a list's length, so sample data is never partial", () => {
  for (const store of SAMPLE_STORES)
    for (const key of Object.keys(modules) as CommerceModule[])
      if ("list" in modules[key])
        expect(sampleCommerceRows(key, { ...filters, storeId: store.id }, today).length, key).toBeLessThanOrEqual(
          LIST_ROWS,
        );
});
