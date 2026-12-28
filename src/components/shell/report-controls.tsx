"use client";

import { Fragment, useId } from "react";
import ChevronDown from "lucide-react/icons/chevron-down";
import SlidersHorizontal from "lucide-react/icons/sliders-horizontal";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/hooks/use-hydrated";
import { useReportNavigation } from "./report-navigation";

/**
 * Every report's own filters, folded behind one button that shows what is
 * applied, one chip per choice, styled like the date button so the two read
 * as the page's controls. One mounted set of form fields, so a draft keeps
 * its place while they fold and a submission before scripts load sends them
 * all. `summary` lists each applied choice in words, one entry per filter
 * (empty entries are dropped); an entry may stream in, as SalesChannelScope
 * does. Update it with the filters, or the button describes a filter that no
 * longer applies. `keepOpen` holds the fields on screen when the report
 * cannot load until one is corrected.
 */
export function ReportControls({
  summary,
  keepOpen = false,
  children,
}: {
  summary: readonly React.ReactNode[];
  keepOpen?: boolean;
  children: React.ReactNode;
}) {
  const id = useId();
  const { filtersOpen: open, setFiltersOpen: setOpen } = useReportNavigation();
  const hydrated = useHydrated();
  const shown = open || keepOpen;
  const applied = summary.filter(Boolean);
  return (
    <div className="flex flex-col gap-3">
      <Button
        type="button"
        variant="outline"
        aria-expanded={shown}
        aria-controls={id}
        data-agent-element="Filters"
        disabled={!hydrated || keepOpen}
        onClick={() => setOpen(!open)}
        className="h-auto min-h-9 w-fit max-w-full justify-start py-1.5 text-left whitespace-normal max-sm:w-full"
      >
        <SlidersHorizontal aria-hidden className="text-muted-foreground" />
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          {/*
            The chips are the button's name, so what it says can never differ from what it shows,
            and a chip that streams in renames it. Hidden punctuation reads "Filters: a · b".
          */}
          <span className="mr-0.5">
            Filters<span className="sr-only">:</span>
          </span>
          {applied.map((entry, index) => (
            <Fragment key={index}>
              {" "}
              <span
                data-slot="applied-filter"
                className="min-w-0 rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium wrap-anywhere text-foreground"
              >
                {index > 0 && (
                  <>
                    <span className="sr-only">·</span>{" "}
                  </>
                )}
                {entry}
              </span>
            </Fragment>
          ))}
        </span>
        <ChevronDown aria-hidden className={cn("ml-auto size-3.5", shown && "rotate-180")} />
      </Button>
      <div id={id} className={cn("flex flex-wrap items-start gap-4 rounded-lg border bg-card p-3", !shown && "hidden")}>
        {children}
      </div>
    </div>
  );
}
