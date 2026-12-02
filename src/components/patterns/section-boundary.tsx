"use client";

/**
 * Keeps a failure inside one report section: its heading stays and the rest
 * of the report keeps working. A DataRegion explains warehouse failures
 * itself; this catches anything else (a bug, an unexpected row) with the
 * server's details redacted in production. A sign-in failure still reaches
 * the route's error boundary.
 */
import { catchError, type ErrorInfo } from "next/error";
import { Button } from "@/components/ui/button";
import { ErrorState } from "./data-states";

function SectionFailure({ heading }: { heading?: string }, { error, retry }: ErrorInfo) {
  if (error instanceof Error && error.name === "ViewerDeniedError") throw error;
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <div className="flex flex-col items-start gap-3">
      {heading && <h2 className="text-lg font-semibold">{heading}</h2>}
      <ErrorState
        title="This section could not load"
        remedy={`Try again, or reload the page.${digest ? ` If it keeps failing, give the app owner this reference: ${digest}.` : ""}`}
      />
      <Button variant="outline" size="sm" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  );
}

export const SectionBoundary = catchError(SectionFailure);
