/** What a report sends while the check that the store has its data is still running. */
import { createElement, Suspense, type FunctionComponent, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DataRegion } from "@/components/patterns/data-region";
import { ReportPage } from "@/components/shell/report-page";
import { TooltipProvider } from "@/components/ui/tooltip";
import { appConfig } from "@/app.config";
import { WarehouseError } from "@/lib/data/warehouse-error";
import type { FakeCall } from "../fake-bigquery/fake-bigquery";
import { goLive, requestHeaders, rowsResponse, withStores } from "../helpers/live";

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.current,
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  useSearchParams: () => new URLSearchParams(),
}));
// The frame and its sections share the check through React's per-request cache, so this needs one: one per test.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <T>(compute: () => T) => {
    const requests = new WeakMap<Headers, T>();
    return (...args: []) => {
      if (compute.length + args.length > 0) return compute(...args);
      if (!requests.has(requestHeaders.current)) requests.set(requestHeaders.current, compute());
      return requests.get(requestHeaders.current);
    };
  },
}));

/** The reports that wait for one source. Today (Live) has its own check and its own empty state. */
const reports = appConfig.nav.filter((item) => item.requirement && item.href !== "/live").map((item) => item.href);
const report = appConfig.nav.find((item) => item.requirement && item.scope !== "all-stores");
const FIGURES = "42 orders";
const MISSING = "is not published for this store yet";

/** A report of one section. */
const openSection = (load: () => Promise<number[]>) =>
  open("streaming-store", ReportPage, {
    title: "Test report",
    description: "What the test shows.",
    pathname: report?.href ?? "",
    params: { store: "streaming-store" },
    children: () =>
      createElement(
        Suspense,
        { fallback: "Loading the section" },
        createElement(DataRegion<number[]>, {
          load,
          isEmpty: (rows) => rows.length === 0,
          emptyMessage: "No orders in this period.",
          timestamp: false,
          children: ([count]) => createElement("p", null, `${count} orders`),
        }),
      ),
  });

/** A page whose queries find nothing, and the answer to the check of its columns, sent when the test says so. */
async function open<P extends object>(
  store: string,
  component: (props: P) => ReactNode | Promise<ReactNode>,
  props: P,
) {
  let answer!: (response: Response) => void;
  const check = new Promise<Response>((resolve) => {
    answer = resolve;
  });
  await goLive({
    submit: withStores(
      (call: FakeCall) =>
        (call.body as { labels?: Record<string, string> }).labels?.sm_query === "module_columns"
          ? check
          : rowsResponse([], []),
      [store],
    ),
  });
  const page = createElement(component as FunctionComponent<P>, props);
  // React holds everything back until it has a <body>, as the app's layout provides.
  const stream = await renderToReadableStream(createElement("body", null, createElement(TooltipProvider, null, page)));
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let sent = "";
  return {
    /** Everything sent once `text` arrives, or by the end of the page without one. */
    async until(text?: string) {
      while (!text || !sent.includes(text)) {
        const { done, value } = await reader.read();
        if (done) return sent;
        sent += decoder.decode(value, { stream: true });
      }
      return sent;
    },
    /** The store's warehouse publishes none of the report's columns. */
    confirmMissing: () => answer(rowsResponse([], [])),
  };
}

it.runIf(report)("sends a section's rows without waiting for the check", async () => {
  const page = await openSection(async () => [42]);
  const sent = await page.until(FIGURES);
  expect(sent).toContain("Test report</h1>");
  expect(sent).toContain(FIGURES);
  expect(sent).not.toContain(MISSING);
  page.confirmMissing();
  await page.until();
});

it.runIf(report).each([
  ["an empty section", async () => []],
  [
    "a failed section",
    async () => {
      throw new WarehouseError("not_found", { relation: "obt_orders" });
    },
  ],
])("lets the missing-data notice speak for %s", async (_, load: () => Promise<number[]>) => {
  const page = await openSection(load);
  const waiting = await page.until("Loading the section");
  expect(waiting).not.toContain("No orders in this period.");
  page.confirmMissing();
  const sent = await page.until();
  expect(sent).toContain(MISSING);
  expect(sent).not.toContain("No orders in this period.");
  // Hosting reads this marker as a broken report, which a store without the data is not.
  expect(sent).not.toContain("data-sm-failure");
});

// Some sections show something without rows, such as a table naming every store. None may appear, then give way to the notice.
it.each(reports)("shows nothing of %s before the notice when the store has none of its data", async (href) => {
  const route = (await import(/* @vite-ignore */ `${process.cwd()}/src/app/(app)${href}/page.tsx`)) as {
    default: (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>;
  };
  const store = `without${href.replaceAll("/", "-")}`;
  const page = await open(store, route.default, { searchParams: Promise.resolve({ store }) });
  await page.until("</footer>");
  // Time for every section to get its empty answer, and to show it if it were going to.
  await new Promise((resolve) => setTimeout(resolve, 100));
  page.confirmMissing();
  const sent = await page.until();
  expect(sent).toContain(MISSING);
  for (const shown of ["<table", 'data-slot="kpi-value"', "Loaded at", "No spend coverage"])
    expect(sent).not.toContain(shown);
});
