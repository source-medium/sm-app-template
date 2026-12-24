"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Only a personal preview opened in follow mode gets this component.
 * Ask the gateway about the selected report, never a branch supplied by the page.
 * A newer build gets a new origin and goes through the usual sign-in there, with
 * the filters, dates and tabs open here.
 */
export function followPreview(location: Pick<Location, "href" | "replace">) {
  const { pathname } = new URL(location.href);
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
    const same = page.pathname === pathname && page.searchParams.get("sm_follow") === "1";
    return same && !signal.aborted ? page : null;
  };
  if (!followed()) return;
  async function check() {
    if (!followed()) return;
    if (!document.hidden) {
      try {
        const result = await fetch(`/__sm/preview?${new URLSearchParams({ route: pathname })}`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          redirect: "error",
          cache: "no-store",
        });
        if ([401, 403, 404].includes(result.status)) return;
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
              url.search === "?sm_follow=1" &&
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
        // A temporary failure leaves the last checked version open.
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
  const following = useSearchParams().get("sm_follow") === "1";
  // Links to other reports leave the parameter out, so following ends there. Going back starts it again.
  useEffect(() => (following ? followPreview(window.location) : undefined), [pathname, following]);
  return null;
}
