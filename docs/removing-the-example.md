# Removing the example views

Start with the route in `src/app/(app)/`. Read its imports to find the
feature. Several routes can share the same implementation.

1. Remove the route folder, including its download handlers, and the matching
   `href` entry from `nav` in `app.config.ts`. Remove icons and configuration
   constants only when no other entry uses them.
2. Search for the feature's imports and route links, including tests. Delete
   the feature folder only if no remaining route uses it. Keep the sign-in,
   data access and store checks for the remaining routes. Review any change
   to `src/lib/auth/`, `src/lib/data/` or `src/middleware.ts` separately.
3. The Templates gallery and its metadata request follow the menu. A removed
   destination no longer offers its presets. If you delete a feature that
   `src/features/templates/presets.ts` or `presets.test.ts` imports, remove its
   imports and examples there too. Keep the source requirements of other
   presets, even when two reports use the same table.
4. Run `pnpm check`. Open Templates and the remaining reports that linked to
   the removed page. Adapt tests that used the removed route as an example
   to exercise a remaining route. SourceMedium's template CI alone checks
   that the full set of preset IDs matches Metabase.

## Examples

**Geography** has its own feature. Remove `src/app/(app)/geography/`,
`src/features/geography/`, the `/geography` menu entry and the now-unused
`Map` icon import. The Overview link and the Geography preset disappear.
Order journeys still needs `obt_orders`. Keep `src/lib/shipping-geography.ts`
for Orders.

**Inventory** shares the Commerce feature with Subscriptions and other routes.
Remove `src/app/(app)/inventory/`, the `/inventory` menu entry and its unused
`inventoryFields` and `inventorySource` constants. Keep the `Package` icon if
Products or Fulfillment uses it. Keep `src/features/commerce/` and its tests.
Check Subscriptions and its preset on a store with data and one without.

## Replacing the starter reports

The home page redirects to the first `nav` entry, so removing Overview just
makes the next entry the home page. Keep at least one entry, or make your own
home page: delete `src/app/page.tsx` and add `src/app/(app)/page.tsx`, which
renders inside the app shell. The redirect sits outside the shell so it
answers before the shell's reads.

To remove them all, repeat the steps for `overview`, `live`, `performance`, `stores`,
`paid-marketing`, `creatives`, `products`, `retention`, `orders`, `geography`, `data`, `commerce`,
`mta` and `templates`, and add your own page first. Keep the shell
(`src/components/shell`), the patterns (`src/components/patterns`,
`src/components/charts`), and `src/lib`; they are what new pages use.

Then point the guidance that names example views at your own pages:

- `AGENTS.md`: "Add a page" (the views to copy and the `live-contract.test.ts`
  to copy).
- `.agents/skills/sm-add-page/SKILL.md` (the example to start from), then run
  `pnpm skills:sync`.
- `src/lib/agent-prompt.ts` and `docs/prompts.md`: the new-page instruction to
  "copy the closest example view".
- `docs/data.md`: the relations table, and comparisons copying Overview's
  `getOverviewReport`.
- `docs/reports.md`: the section for each view you removed.
- `README.md`: the Reports table.

The store picker reads `dim_stores` (`src/lib/data/store-roster.server.ts`),
not a report relation, so it keeps working without Overview.
If your app has no store filter, remove the `FilterBar` from your pages, or
replace `ReportPage` with your own frame.

Removing `stores` also removes the All stores picker option when its `scope: "all-stores"` navigation entry is removed. Remove its dedicated store-scope predicate from `scripts/lib/store-scope.ts`. The shared executive-summary fixtures support Overview and All stores without either feature importing the other.

Unused sample images live in `public/sample-creatives/`; delete them with
Creatives.
The Products example owns `public/sample-products/` and its generation prompts in
`docs/images/sample-product-prompts.json`; remove them with Products.
Both folders also hold SourceMedium's public demo media: when you delete either,
delete `contracts/demo-media-v1/` and `tests/static/demo-media.test.ts` too.

`live` owns Today (Live). Also delete the Live page cases in
`src/lib/data/module-readiness.test.ts`, and remove its store-scope predicate
(`LIVE_FILE`) from `scripts/lib/store-scope.ts`.

`performance` owns its business/platform queries, fixtures, tables and CSV route. Remove `src/app/(app)/performance` and its feature and navigation entry together. Summary date bounds and multi-channel controls are shared with Overview and remain useful without Performance.

`data` owns its source allowlist and example tabs. Shared metadata/binding helpers and AboutData do not import either feature. Keep the vendored metric fixture while any remaining example uses it.

`commerce` owns Subscriptions, Inventory, Fulfillment, Customer service and Order journeys: five
routes over one feature folder. When removing all five, remove `src/features/commerce/`, the five route folders, their
`nav` entries, `tests/unit/commerce-*.test.ts`, `tests/helpers/commerce-statements.ts` and
`tests/test_commerce_sql.py` together (CI and `pnpm check` skip a SQL run once its file is gone).
`src/lib/data/module-readiness.test.ts` and `e2e/phone.spec.ts` use these entries as examples of
gated sections; point them at your own gated report.

`mta` owns Multi-touch attribution and Attribution health: two routes over one feature folder. When removing both, remove
`src/features/mta/`, the two route folders, their `nav` entries, `tests/unit/mta-sql-statements.test.ts` and `tests/test_mta_sql.py` together. The
other attribution reports stop linking to them once the entries are gone. Remove `tests/sql_harness.py` only
when `commerce` goes too.
