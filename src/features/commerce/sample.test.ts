import { expect, it } from "vitest";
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
