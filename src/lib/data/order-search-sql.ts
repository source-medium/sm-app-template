/**
 * An order found by what a person types: its name starting with the text, with or without the
 * leading #, or an exact match on one of `exactColumns` (an ID or order number the relation has).
 * The text binds as `@search`; the columns are code constants, never browser input.
 */
export function orderSearchSql(exactColumns: readonly string[]) {
  const exact = exactColumns.map((column) => `\n  OR ${column} = @search`).join("");
  return `(STARTS_WITH(LOWER(order_name), LOWER(@search))
  OR STARTS_WITH(LOWER(order_name), CONCAT('#', LOWER(@search)))${exact})`;
}
