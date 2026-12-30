import { startTransition } from "react";
import { act, render, screen } from "@testing-library/react";
import { renderToReadableStream } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

const { router, navigationModule } = await vi.hoisted(() => import("../helpers/navigation"));
vi.mock("next/navigation", () => navigationModule());
// A customer can rename or remove every starter report.
vi.mock("@/app.config", async (importOriginal) => {
  const config = await importOriginal<typeof import("@/app.config")>();
  const { default: icon } = await import("lucide-react/icons/table");
  const nav = [
    { href: "/current", label: "Current report", icon },
    { href: "/other", label: "Other report", icon },
  ];
  return { ...config, appConfig: { ...config.appConfig, nav } };
});

beforeEach(() => {
  router.reset();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

type Missing = Record<string, string>;
const storeCount = Promise.resolve(1);
const unavailable = { "/other": "No rows" };
function sidebar(missing: Promise<Missing>, requestId = "first") {
  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar adminUrl="/" requestId={requestId} theme="system" storeCount={storeCount} missing={missing} />
        <main>{`Report ${requestId}`}</main>
      </SidebarProvider>
    </TooltipProvider>
  );
}

it("streams the report shell with sidebar availability still pending", async () => {
  const availability = Promise.withResolvers<Missing>();
  const stream = await renderToReadableStream(sidebar(availability.promise));
  let complete = false;
  void stream.allReady.then(() => {
    complete = true;
  });
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let shell = "";
  while (!shell.includes("Report first")) {
    const chunk = await reader.read();
    if (chunk.done) break;
    shell += chunk.value;
  }
  // Finishing HTML early makes the Worker buffer hydration data until all promises settle.
  const pendingAtReport = !complete;
  availability.resolve({});
  await stream.allReady;
  await reader.cancel();
  expect(shell).toContain("Report first");
  expect(shell).toContain("Current report");
  expect(pendingAtReport).toBe(true);
});

it.each(["store=b", "store=a&scope=all"])(
  "keeps focus and ignores stale availability after switching to %s",
  async (search) => {
    router.search = "store=a";
    const initial = Promise.withResolvers<Missing>();
    const { rerender } = await act(async () => render(sidebar(initial.promise)));
    const link = screen.getByRole("link", { name: "Current report" });
    link.focus();
    await act(async () => initial.resolve(unavailable));
    expect(screen.getByText("Needs data")).toBeVisible();
    expect(link).toHaveFocus();

    const stale = Promise.withResolvers<Missing>();
    await act(async () => rerender(sidebar(stale.promise, "refresh")));
    expect(screen.getByText("Needs data")).toBeVisible();
    router.search = search;
    const current = Promise.withResolvers<Missing>();
    await act(async () => rerender(sidebar(current.promise, "current")));
    expect(screen.queryByText("Needs data")).toBeNull();
    await act(async () => current.resolve(unavailable));
    expect(screen.getByText("Needs data")).toBeVisible();
    await act(async () => stale.resolve({}));
    expect(screen.getByText("Needs data")).toBeVisible();
    expect(link).toHaveFocus();
  },
);

it("ignores the first store's late result while the next store is still loading", async () => {
  router.search = "store=a";
  const first = Promise.withResolvers<Missing>();
  const { rerender } = await act(async () => render(sidebar(first.promise)));
  router.search = "store=b";
  const next = Promise.withResolvers<Missing>();
  await act(async () => rerender(sidebar(next.promise, "next")));
  await act(async () => first.resolve(unavailable));
  expect(screen.queryByText("Needs data")).toBeNull();
  await act(async () => next.resolve(unavailable));
  expect(screen.getByText("Needs data")).toBeVisible();
});

it("shows a report opened in a transition while the next sidebar check is pending", async () => {
  const { rerender } = await act(async () => render(sidebar(Promise.resolve(unavailable))));
  expect(screen.getByText("Needs data")).toBeVisible();
  const next = Promise.withResolvers<Missing>();
  await act(async () => startTransition(() => rerender(sidebar(next.promise, "next"))));
  const heading = screen.getByRole("main").textContent;
  await act(async () => next.resolve({}));
  expect(heading).toBe("Report next");
  expect(screen.queryByText("Needs data")).toBeNull();
});
