import * as React from "react";

const MOBILE_BREAKPOINT = 768;
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

/** The live answer, for an event handler. */
export const isMobileViewport = () => window.matchMedia(QUERY).matches;

/** False on the server and during hydration, then the live media-query result. */
export function useIsMobile() {
  return React.useSyncExternalStore(subscribe, isMobileViewport, () => false);
}
