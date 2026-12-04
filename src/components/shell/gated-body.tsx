"use client";
import { use, type ReactNode } from "react";

/**
 * The report body, or what replaces it once the server confirms the whole view
 * is missing. A client component on purpose: the server renders `children` as
 * soon as the page does, so the body's queries run beside the availability
 * check, and only the choice of what to show waits for it. It sits in the
 * page's own stream, not in a Suspense boundary of its own: a body that
 * streamed in later could be client-rendered beside its server copy when the
 * layout updates during hydration (the phone sidebar).
 */
export function GatedBody({ miss, children }: { miss: Promise<ReactNode>; children: ReactNode }) {
  return use(miss) ?? children;
}
