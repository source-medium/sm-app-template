/**
 * Reading the warehouse with no key: the Worker's binding signs each request
 * in, no token ever passes through the app, and a Worker SourceMedium does not
 * recognize fails with that reason instead of falling back to a key or samples.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig } from "@/lib/config/env.server";
import { emit, setLogEmitter } from "@/lib/data/log";
import { warehouseFor } from "@/lib/data/warehouse.server";
import { createFakeBigQuery, hang, queryResponse } from "../fake-bigquery/fake-bigquery";
import { liveEnv, makeServiceAccountKey } from "../helpers/service-account";

const key = await makeServiceAccountKey();
const originalEmit = emit;
const REQUEST = { name: "overview_daily", sql: "SELECT 1 AS n" };
const keylessEnv = (overrides: Record<string, string | undefined> = {}) =>
  liveEnv(key, { SM_APP_KEY: undefined, SM_WAREHOUSE_SIGN_IN: "cloudflare", ...overrides });

function warehouse(env = keylessEnv({ SM_APPLICATION_ID: crypto.randomUUID() })) {
  const config = parseConfig(env);
  if (config.status !== "ok" || config.mode !== "live") throw new Error("expected live");
  return warehouseFor(config.live);
}

/** The Worker's bindings, as `cloudflare:workers` gives them. */
function bindings(env: Record<string, unknown>) {
  vi.spyOn(process, "getBuiltinModule").mockImplementation(((name: string) =>
    name === "cloudflare:workers" ? { env, waitUntil: () => undefined } : undefined) as never);
}

beforeEach(() => {
  setLogEmitter(() => undefined);
  // Nothing may leave by any other route.
  vi.stubGlobal("fetch", () => Promise.reject(new Error("the platform's fetch was used")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLogEmitter(originalEmit);
});

describe("keyless configuration", () => {
  it("is live and protected with six values and no key", () => {
    const config = parseConfig(keylessEnv());
    expect(config).toMatchObject({ status: "ok", mode: "live", live: { signIn: "cloudflare" } });
    expect(JSON.stringify(config, (_, value) => (typeof value === "bigint" ? String(value) : value))).not.toContain(
      '"key"',
    );
  });

  it("still needs a viewer guard and every value", () => {
    const problems = (overrides: Record<string, string | undefined>) => {
      const config = parseConfig(keylessEnv(overrides));
      return config.status === "error" ? config.problems.map(({ variable }) => variable) : [];
    };
    expect(problems({ APP_BASIC_AUTH: undefined })).toEqual(["APP_BASIC_AUTH"]);
    expect(problems({ SM_DATA_PROJECT_ID: undefined })).toEqual(["SM_DATA_PROJECT_ID"]);
    expect(problems({ BIGQUERY_LOCATION: "nowhere at all" })).toEqual(["BIGQUERY_LOCATION"]);
    expect(problems({ SM_WAREHOUSE_SIGN_IN: "google" })).toEqual(["SM_WAREHOUSE_SIGN_IN"]);
  });

  it("never shows sample data when its values are lost", () => {
    const config = parseConfig({ SM_WAREHOUSE_SIGN_IN: "cloudflare" });
    expect(config.status).toBe("error");
  });

  it("ignores a key left over from before the switch", () => {
    for (const leftover of [{ SM_CONNECTION: "left-over" }, { SM_APP_KEY: key.base64 }])
      expect(parseConfig(keylessEnv(leftover))).toMatchObject({ mode: "live", live: { signIn: "cloudflare" } });
  });

  it("belongs to a deployed copy, not to a hosted app or a local preview", () => {
    for (const SM_HOSTING of ["managed-dev", "managed", "local-gcloud"]) {
      const config = parseConfig({ SM_HOSTING, SM_WAREHOUSE_SIGN_IN: "cloudflare" });
      expect(config.status === "error" && config.problems.map(({ variable }) => variable)).toContain(
        "SM_WAREHOUSE_SIGN_IN",
      );
    }
  });
});

describe("keyless queries", () => {
  it("go through the binding and carry no token", async () => {
    const seen: Request[] = [];
    const fake = createFakeBigQuery({
      submit: () =>
        Response.json(
          queryResponse({ schema: { fields: [{ name: "n", type: "INTEGER" }] }, rows: [{ f: [{ v: "1" }] }] }),
        ),
    });
    bindings({
      SM_WAREHOUSE: {
        fetch: (input: string, init: RequestInit) => {
          seen.push(new Request(input, init));
          return fake.fetch(input, init);
        },
      },
    });
    const result = await warehouse().query(REQUEST);
    expect(result.rows).toHaveLength(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.has("authorization")).toBe(false);
  });

  it("wait for a slow query, and cancel one that is given up, through the binding too", async () => {
    const seen: string[] = [];
    let finishes = true;
    const fake = createFakeBigQuery({
      submit: () => Response.json(queryResponse({ jobComplete: false, rows: undefined })),
      poll: (_call, signal) => (finishes ? Response.json(queryResponse()) : hang(signal)),
    });
    bindings({
      SM_WAREHOUSE: {
        fetch: (input: string, init: RequestInit) => {
          const request = new Request(input, init);
          seen.push(`${request.method} ${request.headers.has("authorization")}`);
          return fake.fetch(input, init);
        },
      },
    });
    expect((await warehouse().query(REQUEST)).rows).toHaveLength(1);
    expect(fake.calls.map(({ kind }) => kind)).toEqual(["submit", "poll"]);

    finishes = false;
    const controller = new AbortController();
    const abandoned = warehouse().query(REQUEST, { signal: controller.signal });
    abandoned.catch(() => undefined);
    await vi.waitFor(() => expect(fake.count("poll")).toBe(2));
    controller.abort();
    await expect(abandoned).rejects.toMatchObject({ kind: "cancelled" });
    expect(fake.count("cancel")).toBe(1);
    expect(seen).toEqual(["POST false", "GET false", "POST false", "GET false", "POST false"]);
  });

  it.each(["gcp_impersonation_denied", "gcp_exchange_denied", "gcp_identity_provider_invalid"])(
    "say the Worker is not connected on %s, without repeating the message",
    async (code) => {
      bindings({
        SM_WAREHOUSE: { fetch: () => Promise.reject(new Error(`${code}: grant a role on private@example.test`)) },
      });
      const error = await warehouse()
        .query(REQUEST)
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ kind: "worker_not_connected", reason: code });
      expect(JSON.stringify(error) + String(error)).not.toContain("private@");
    },
  );

  it("say so too when BigQuery refuses the token itself, as in the first minute after a revoke", async () => {
    const refused = Response.json({ error: { code: 401, status: "UNAUTHENTICATED" } }, { status: 401 });
    bindings({ SM_WAREHOUSE: { fetch: () => Promise.resolve(refused) } });
    await expect(warehouse().query(REQUEST)).rejects.toMatchObject({ kind: "worker_not_connected", status: 401 });
  });

  it("treat Google being unavailable as a lost request, not a lost connection", async () => {
    bindings({ SM_WAREHOUSE: { fetch: () => Promise.reject(new Error("gcp_unavailable: STS returned 503")) } });
    await expect(warehouse().query(REQUEST)).rejects.toMatchObject({ kind: "submission_indeterminate" });
  });

  it("stop with the same answer where there is no binding, such as a local run", async () => {
    bindings({});
    await expect(warehouse().query(REQUEST)).rejects.toMatchObject({
      kind: "worker_not_connected",
      reason: "no_binding",
    });
  });

  it("fail the first data check, never a key check, when the Worker is not approved", async () => {
    bindings({ SM_WAREHOUSE: { fetch: () => Promise.reject(new Error("gcp_impersonation_denied: no")) } });
    const report = await warehouse().checkConnection();
    expect(report.checks.map(({ name, status }) => [name, status])).toEqual([["Report dataset", "fail"]]);
    expect(report.checks[0]?.message).toContain("connect it again");
  });
});
