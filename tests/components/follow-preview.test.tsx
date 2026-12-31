import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FollowPreview, followPreview } from "@/components/shell/follow-preview";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const current = "https://one.sourcemedium.app/weekly?sm_follow=1";
const next = "https://two.sourcemedium.app/weekly?sm_follow=1";
const request = vi.fn<typeof fetch>();
const tick = () => vi.advanceTimersByTimeAsync(5_000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request.mockReset());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("never polls a pinned URL", async () => {
  expect(followPreview({ href: "https://one.sourcemedium.app/weekly", replace: vi.fn() })).toBeUndefined();
  await tick();
  expect(request).not.toHaveBeenCalled();
});

it("backs off an idle tab and cancels on unmount", async () => {
  request.mockImplementation(async () => Response.json({ next: null }));
  const stop = followPreview({ href: current, replace: vi.fn() });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(request).toHaveBeenCalledTimes(24);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(request).toHaveBeenCalledTimes(25);
  stop?.();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(request).toHaveBeenCalledTimes(25);
});

it("keeps the current report until a newer checked version arrives, then navigates once", async () => {
  const location = { href: current, replace: vi.fn() };
  request
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ next: null }))
    .mockResolvedValueOnce(Response.json({ next: "https://wrong.example.org/weekly" }))
    .mockResolvedValueOnce(Response.json({ next }));
  const stop = followPreview(location);
  await tick();
  await tick();
  await tick();
  expect(location.replace).not.toHaveBeenCalled();
  await tick();
  expect(location.replace).toHaveBeenCalledWith(next);
  await tick();
  expect(request).toHaveBeenCalledTimes(4);
  expect(request).toHaveBeenCalledWith(
    "/__sm/preview?route=%2Fweekly",
    expect.objectContaining({ cache: "no-store", redirect: "error" }),
  );
  stop?.();
});

it("keeps following through filter, date and tab changes, and opens the next version with them", async () => {
  const location = { href: current, replace: vi.fn() };
  request.mockResolvedValueOnce(Response.json({ next: null })).mockImplementationOnce(async () => {
    // A tab opened while the answer is on its way.
    location.href += "&view=compare#credit";
    return Response.json({ next });
  });
  followPreview(location);
  await tick();
  location.href = `${current}&store=a&from=2026-12-01&to=2026-12-07&names=%5B%22A+%26+B%22%5D`;
  await tick();
  expect(request).toHaveBeenLastCalledWith("/__sm/preview?route=%2Fweekly", expect.anything());
  expect(location.replace).toHaveBeenCalledExactlyOnceWith(
    `${next}&store=a&from=2026-12-01&to=2026-12-07&names=%5B%22A+%26+B%22%5D&view=compare`,
  );
});

it("accepts only the gateway's own address for the next version, whatever the page's filters are", async () => {
  const location = { href: `${current}&store=a`, replace: vi.fn() };
  const refused = [
    "https://two.sourcemedium.app/weekly?sm_follow=1&store=a",
    "https://two.sourcemedium.app/other?sm_follow=1",
    "https://two.sourcemedium.app:8443/weekly?sm_follow=1",
    "http://two.sourcemedium.app/weekly?sm_follow=1",
    "https://two.example.org/weekly?sm_follow=1",
  ];
  for (const address of refused) request.mockResolvedValueOnce(Response.json({ next: address }));
  const stop = followPreview(location);
  for (const _ of refused) await tick();
  expect(request).toHaveBeenCalledTimes(refused.length);
  expect(location.replace).not.toHaveBeenCalled();
  stop?.();
});

it("stops when the page leaves follow mode", async () => {
  const location = { href: current, replace: vi.fn() };
  followPreview(location);
  location.href = "https://one.sourcemedium.app/weekly?store=a";
  await tick();
  location.href = current;
  await tick();
  expect(request).not.toHaveBeenCalled();
});

it("follows the report its address names: not another report, and again after going back", async () => {
  request.mockImplementation(async () => Response.json({ next: null }));
  const open = (path: string) => window.history.replaceState(null, "", path);
  open("/weekly?sm_follow=1");
  const { rerender } = render(<FollowPreview />);
  await tick();
  expect(request).toHaveBeenCalledTimes(1);
  open("/overview?store=a");
  rerender(<FollowPreview />);
  await tick();
  await tick();
  expect(request).toHaveBeenCalledTimes(1);
  open("/weekly?sm_follow=1");
  rerender(<FollowPreview />);
  await tick();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith("/__sm/preview?route=%2Fweekly", expect.anything());
  open("/");
});

it("pauses when hidden, stops on revocation, and ignores late replies after navigation", async () => {
  const location = { href: current, replace: vi.fn() };
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  followPreview(location);
  await tick();
  expect(request).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  await tick();
  await tick();
  expect(request).toHaveBeenCalledTimes(1);
  request.mockImplementationOnce(async () => {
    location.href = "https://one.sourcemedium.app/other";
    return Response.json({ next });
  });
  followPreview(location);
  await tick();
  expect(location.replace).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
});

it("hands off one saved edit to its checked page with filters and stops following", async () => {
  const commit = "a".repeat(40);
  const location = { href: current.replace("=1", "=" + commit) + "&store=a", replace: vi.fn() };
  const checked = next.split("?")[0];
  request.mockResolvedValueOnce(Response.json({ next })).mockResolvedValueOnce(Response.json({ next: checked }));
  followPreview(location);
  await tick();
  expect(request).toHaveBeenCalledWith("/__sm/preview?route=%2Fweekly&commit=" + commit, expect.anything());
  expect(location.replace).not.toHaveBeenCalled();
  await tick();
  expect(location.replace).toHaveBeenCalledExactlyOnceWith(checked + "?store=a");
  await tick();
  expect(request).toHaveBeenCalledTimes(2);
});

function navigationStart() {
  const navigation = new EventTarget();
  vi.stubGlobal("navigation", navigation);
  return (url: string, downloadRequest: string | null = null) => {
    const controller = new AbortController();
    navigation.dispatchEvent(
      Object.assign(new Event("navigate"), { destination: { url }, downloadRequest, signal: controller.signal }),
    );
    return controller;
  };
}

it("never lets an earlier check cancel a new preview navigation, even across multiple polls", async () => {
  const navigate = navigationStart();
  const location = { href: current.replace("=1", "=" + "a".repeat(40)), replace: vi.fn() };
  const checked = next.split("?")[0];
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json({ next: checked }));
  const stop = followPreview(location);
  await tick();
  // The old document still sees its original address until the new response commits.
  const departure = navigate("https://control.example/apps/preview?commit=" + "b".repeat(40));
  pending.resolve(Response.json({ next: checked }));
  await tick();
  await tick();
  expect(location.replace).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
  departure.abort();
  await tick();
  expect(location.replace).toHaveBeenCalledExactlyOnceWith(checked);
  stop?.();
});

it("keeps following after a download or returning from another page", async () => {
  const navigate = navigationStart();
  const location = { href: current, replace: vi.fn() };
  request.mockResolvedValueOnce(Response.json({ next: null })).mockResolvedValueOnce(Response.json({ next }));
  const stop = followPreview(location);
  navigate("https://one.sourcemedium.app/weekly/export");
  await tick();
  expect(request).toHaveBeenCalledTimes(1);
  navigate("https://two.sourcemedium.app/weekly");
  await tick();
  expect(request).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  navigate("https://two.sourcemedium.app/weekly", "report.csv");
  // A server can also send Content-Disposition without a download attribute.
  navigate("https://files.example/weekly/export");
  navigate("mailto:contact@example.org");
  await tick();
  expect(location.replace).toHaveBeenCalledExactlyOnceWith(next);
  stop?.();
});

it("discards a late answer after another save opens on the same report", async () => {
  const location = { href: current.replace("=1", "=" + "a".repeat(40)), replace: vi.fn() };
  request.mockImplementationOnce(async () => {
    location.href = current.replace("=1", "=" + "b".repeat(40));
    return Response.json({ next: next.split("?")[0] });
  });
  followPreview(location);
  await tick();
  await tick();
  expect(location.replace).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
  expect(followPreview({ href: current + "bad", replace: vi.fn() })).toBeUndefined();
});

it("marks work in progress until handoff and explains when checks stop", async () => {
  const open = (mode: string) => window.history.replaceState(null, "", "/weekly?sm_follow=" + mode);
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  open("a".repeat(40));
  const view = render(<FollowPreview />);
  expect(view.getByRole("status").textContent).toContain("Checking this edit");
  await act(async () => {
    await tick();
  });
  expect(view.getByRole("status").textContent).toContain("Reopen the saved link");
  open("1");
  view.rerender(<FollowPreview />);
  expect(view.queryByRole("status")).toBeNull();
  window.history.replaceState(null, "", "/");
});
