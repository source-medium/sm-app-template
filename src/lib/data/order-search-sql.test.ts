import { expect, it } from "vitest";
import { orderSearchSql } from "./order-search-sql";

it("matches a name's start with or without the #, then each exact column, all against the one bound search", () => {
  const sql = orderSearchSql(["order_number", "order_id"]);
  expect(sql).toContain("STARTS_WITH(LOWER(order_name), LOWER(@search))");
  expect(sql).toContain("STARTS_WITH(LOWER(order_name), CONCAT('#', LOWER(@search)))");
  expect(sql).toContain("OR order_number = @search");
  expect(sql).toContain("OR order_id = @search");
  // Nothing typed reaches the statement: the only placeholder is @search.
  expect(new Set(sql.match(/@\w+/g))).toEqual(new Set(["@search"]));
});

it("searches only the exact columns a relation has", () => {
  const sql = orderSearchSql(["order_id"]);
  expect(sql).toContain("OR order_id = @search");
  expect(sql).not.toContain("order_number");
});
