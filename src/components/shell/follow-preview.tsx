"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Only a personal preview opened in follow mode gets this component.
 * Ask the gateway about the selected report, never a branch supplied by the page.
 * A newer build gets a new origin and goes through the usual sign-in there, with
 * the filters, dates and tabs open here.
 */
export function followPreview(location: Pick<Location, "href" | "replace">, onStopped?: () => void) {
  const initial = new URL(location.href);
  const { pathname } = initial;
  const mode = initial.searchParams.get("sm_follow");
  // A working preview follows just this save. The checked destination
  // stops following, even if another save has landed on the same branch.
  if (!mode || (mode !== "1" && !/^[0-9a-f]{40}$/.test(mode))) return;
  const params = new URLSearchParams({ route: pathname });
  if (mode !== "1") params.set("commit", mode);
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  // Most builds finish within two minutes. Leave an idle tab following at
  // a lower rate after that, and make no requests while it is hidden.
  const fastUntil = Date.now() + 120_000;
  const schedule = () => setTimeout(() => void check(), Date.now() < fastUntil ? 5_000 : 30_000);
  /** The page as it is now, while it is still this report in follow mode. */
  const followed = () => {
    const page = new URL(location.href);
    const same = page.pathname === pathname && page.searchParams.get("sm_follow") === mode;
    return same && !signal.aborted ? page : null;
  };
  if (!followed()) return;
  async function check() {
    if (!followed()) return;
    if (!document.hidden) {
      try {
        const result = await fetch(`/__sm/preview?${params}`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          redirect: "error",
          cache: "no-store",
        });
        if ([401, 403, 404].includes(result.status)) {
          if (followed()) onStopped?.();
          return;
        }
        if (result.ok) {
          const { next } = await result.json();
          const page = followed();
          if (next && page && !document.hidden) {
            const url = new URL(next);
            if (
              url.protocol === "https:" &&
              !url.username &&
              !url.password &&
              !url.port &&
              url.pathname === pathname &&
              url.search === (mode === "1" ? "?sm_follow=1" : "") &&
              !url.hash &&
              url.hostname !== page.hostname &&
              url.hostname.slice(url.hostname.indexOf(".")) === page.hostname.slice(page.hostname.indexOf("."))
            ) {
              for (const [name, value] of page.searchParams)
                if (name !== "sm_follow") url.searchParams.append(name, value);
              location.replace(url.href);
              return;
            }
          }
        }
      } catch {
        // Retry temporary failures with the current report still open.
      }
    }
    if (followed()) timer = schedule();
  }
  timer = schedule();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

export function FollowPreview() {
  const pathname = usePathname();
  const following = useSearchParams().get("sm_follow");
  // Links to other reports leave the parameter out, so following ends there. Going back starts it again.
  const [stopped, setStopped] = useState<string>();
  useEffect(() => {
    if (following) return followPreview(window.location, () => setStopped(following));
  }, [pathname, following]);
  if (!following || following === "1") return null;
  return (
    <div
      role="status"
      className="pointer-events-none fixed right-4 bottom-4 z-50 max-w-xs rounded-md border bg-card px-3 py-2 text-sm text-card-foreground shadow-sm"
    >
      {stopped === following
        ? "Preview stopped updating. Reopen the saved link in chat for details."
        : "Private preview · Checking this edit…"}
    </div>
  );
}
