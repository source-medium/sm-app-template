"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

function sameReportOnAnotherHost(page: URL, target: URL) {
  return (
    target.protocol === "https:" &&
    !target.username &&
    !target.password &&
    !target.port &&
    target.pathname === page.pathname &&
    target.hostname !== page.hostname &&
    target.hostname.slice(target.hostname.indexOf(".")) === page.hostname.slice(page.hostname.indexOf("."))
  );
}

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
  // A different preview opens on another origin. Until it commits, location.href
  // still names this one and a late replace() would cancel the user's click.
  let departure: AbortSignal | undefined;
  if ("navigation" in window && window.navigation instanceof EventTarget) {
    const navigate = (event: Event) => {
      const { destination, downloadRequest, signal } = event as Event & {
        destination: { url: string };
        downloadRequest: string | null;
        signal: AbortSignal;
      };
      // Only pause for a saved link or the report on another preview host.
      // An unrelated download can finish without canceling its navigation.
      if (downloadRequest !== null) return;
      const target = new URL(destination.url);
      const savedLink =
        target.protocol === "https:" && target.origin !== initial.origin && target.pathname === "/apps/preview";
      if (savedLink || sameReportOnAnotherHost(initial, target)) departure = signal;
    };
    window.navigation.addEventListener("navigate", navigate, { signal });
    window.addEventListener(
      "pageshow",
      (event) => {
        if (event.persisted) departure = undefined;
      },
      { signal },
    );
  }
  const active = () => !document.hidden && (!departure || departure.aborted);
  async function check() {
    if (!followed()) return;
    if (active()) {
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
          if (next && page && active()) {
            const url = new URL(next);
            if (
              sameReportOnAnotherHost(page, url) &&
              url.search === (mode === "1" ? "?sm_follow=1" : "") &&
              !url.hash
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
