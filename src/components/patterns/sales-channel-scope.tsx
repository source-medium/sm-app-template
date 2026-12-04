import { Suspense } from "react";
import { salesChannelLabel } from "@/lib/filters";

/**
 * A report's sales-channel scope for its filter summary, named by its actual channels: the
 * selected ones, or with none selected the roster's, streamed in when it loads. Pass the same
 * roster promise the picker loads, so the two never disagree and the roster is read once. A roster
 * that fails leaves "All sales channels"; the picker reports the failure.
 */
export function SalesChannelScope({ selection, roster }: { selection: string | null; roster: Promise<string[]> }) {
  if (selection) return salesChannelLabel(selection);
  return (
    <Suspense fallback={<span className="text-muted-foreground">Loading channels</span>}>
      <RosterScope roster={roster} />
    </Suspense>
  );
}

async function RosterScope({ roster }: { roster: Promise<string[]> }) {
  return salesChannelLabel(null, await roster.catch(() => []));
}
