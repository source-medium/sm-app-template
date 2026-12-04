import { Suspense } from "react";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { MultiChannelFilter, SalesChannelFilter } from "@/components/patterns/multi-channel-filter";
import type { OverviewFilters } from "./queries";

/** `roster` is getOverviewChannels for the same filters, shared with the summary's SalesChannelScope. */
export function OverviewControls({ filters, roster }: { filters: OverviewFilters; roster: Promise<string[]> }) {
  const applied = <MultiChannelFilter channels={[]} />;
  return (
    <SalesChannelFilter
      key={`${filters.storeId}|${filters.range.from}|${filters.range.to}|${filters.channel}`}
      value={filters.channel}
    >
      <Suspense
        key={`${filters.storeId}|${filters.range.from}|${filters.range.to}|${filters.channel}`}
        fallback={<LoadingState variant="control" label="Loading sales channels" />}
      >
        <DataRegion
          timestamp={false}
          load={() => roster}
          isEmpty={() => false}
          emptyMessage="No sales channels in this range."
          errorContent={applied}
        >
          {(channels) => <MultiChannelFilter channels={channels} />}
        </DataRegion>
      </Suspense>
    </SalesChannelFilter>
  );
}
