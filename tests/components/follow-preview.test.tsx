import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { followPreview } from "@/components/shell/follow-preview";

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
