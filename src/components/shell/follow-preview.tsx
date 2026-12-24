"use client";

import { useEffect } from "react";

/**
 * Only a personal preview opened in follow mode gets this component.
 * Ask the gateway about the selected report, never a branch supplied by the page.
 * A newer build gets a new origin and goes through the usual sign-in there.
 */
export function followPreview(location: Pick<Location, "href" | "replace">) {
  const page = new URL(location.href);
  if (page.searchParams.get("sm_follow") !== "1") return;
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  // Most builds finish within two minutes. Leave an idle tab following at
  // a lower rate after that, and make no requests while it is hidden.
  const fastUntil = Date.now() + 120_000;
  const schedule = () => setTimeout(() => void check(), Date.now() < fastUntil ? 5_000 : 30_000);
  const active = () => !signal.aborted && location.href === page.href;
  async function check() {
    if (!active()) return;
    if (!document.hidden) {
      try {
        const result = await fetch(`/__sm/preview?${new URLSearchParams({ route: page.pathname })}`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          redirect: "error",
          cache: "no-store",
        });
        if ([401, 403, 404].includes(result.status)) return;
        if (result.ok) {
          const { next } = await result.json();
          if (next && active() && !document.hidden) {
            const url = new URL(next);
            if (
              url.protocol === "https:" &&
              !url.username &&
              !url.password &&
              !url.port &&
              url.pathname === page.pathname &&
              url.search === "?sm_follow=1" &&
              url.hostname !== page.hostname &&
              url.hostname.slice(url.hostname.indexOf(".")) === page.hostname.slice(page.hostname.indexOf("."))
            ) {
              location.replace(url.href);
              return;
            }
          }
        }
      } catch {
        // A temporary failure leaves the last checked version open.
      }
    }
    if (active()) timer = schedule();
  }
  timer = schedule();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

export function FollowPreview() {
  useEffect(() => followPreview(window.location), []);
  return null;
}
