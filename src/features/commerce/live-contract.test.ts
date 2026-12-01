import { assert, expect, it } from "vitest";
import { appConfig } from "@/app.config";
import { expectEveryQueryScopedTo, goLive, rowsResponse } from "../../../tests/helpers/live";
import { modules, type CommerceModule } from "./modules";
import { getCommerceRows } from "./queries";

it("submits each commerce section with its declared warehouse sources and bound filters", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  const filters = { storeId: "shop & branch", range: { from: "2026-10-01", to: "2026-10-28" } };
  const requirements = new Map(appConfig.nav.flatMap((report) => Object.entries(report.sections ?? {})));

  for (const key of Object.keys(modules) as CommerceModule[]) {
    const source = requirements.get(key);
    assert.isDefined(source, key);
    await getCommerceRows(key, filters, "America/New_York", filters.range.to);
    const query = fake.submitted().at(-1);
    assert.isDefined(query, key);
    const identifiers = new Set(query.query.match(/\b[a-z_][a-z_0-9]*\b/gi));
    for (const required of [source, ...(source.alsoRequires ?? [])]) {
      for (const field of required.fields ?? [])
        expect(identifiers, key + " requires unused field " + field).toContain(field);
    }
    const relations = [...query.query.matchAll(/`[^\s`]+\.[^\s`]+\.([\w]+)`/g)].map((match) => match[1]);
    expect(new Set(relations), key).toEqual(
      new Set([source.relation, ...(source.alsoRequires ?? []).map((r) => r.relation)]),
    );
    const parameters = new Set(query.queryParameters.map((param) => param.name));
    expect(parameters, key).toEqual(new Set([...query.query.matchAll(/@(\w+)/g)].map((match) => match[1])));
  }
  expect(fake.submitted()).toHaveLength(Object.keys(modules).length);
  expectEveryQueryScopedTo(fake, filters.storeId);
});
