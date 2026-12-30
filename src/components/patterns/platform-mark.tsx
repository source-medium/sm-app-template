import { hasPlatformMark, platformMark } from "@/lib/platform-marks";
import { cn } from "@/lib/utils";

/**
 * A platform's mark, always beside its name: it helps a row or card be recognized at a glance and
 * says nothing the name does not. A platform without a mark renders nothing, or a blank of the same
 * size with `reserve`. Both center themselves, so in a baseline-aligned row the text sets the baseline.
 */
export function PlatformMark({
  platform,
  className,
  reserve,
}: {
  platform: string | null | undefined;
  className?: string;
  reserve?: boolean;
}) {
  const src = platformMark(platform);
  if (!src) return reserve ? <span aria-hidden className={cn("size-5 shrink-0 self-center", className)} /> : null;
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-5 shrink-0 items-center justify-center self-center overflow-hidden rounded-sm border bg-mark-ground",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local mark; next/image adds nothing here */}
      <img src={src} alt="" className="size-[70%] object-contain" />
    </span>
  );
}

/**
 * The marks for a list of names outside a DataTable, which does this per column itself (a cell's `platform`):
 * where any name has a mark, the others keep a blank of its size.
 */
export function alignedPlatformMarks(values: (string | null | undefined)[]) {
  const reserve = hasPlatformMark(values);
  return (value: string | null | undefined) => <PlatformMark platform={value} reserve={reserve} />;
}
