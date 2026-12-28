/**
 * The four states every data region renders, shipped as one contract:
 * loading, empty, error (with the doctor's remedy), and incompatible schema
 * (naming the relation and column). Use DataRegion to get all four.
 */
import AlertTriangle from "lucide-react/icons/triangle-exclamation-point";
import FileWarning from "lucide-react/icons/file-exclamation-point";
import Inbox from "lucide-react/icons/inbox";
import { Skeleton } from "@/components/ui/skeleton";
import { cardGridStyles } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { supportRequestId, type WarehouseError } from "@/lib/data/warehouse-error";

/** A correlation ID only, never arbitrary upstream text. */
export function SupportCode({ requestId }: { requestId?: string | null }) {
  const id = supportRequestId(requestId);
  return id ? (
    <p className="mt-2 text-xs">
      Support code: <code className="break-all select-all">{id}</code>
    </p>
  ) : null;
}

export function LoadingState({
  variant,
  label,
  rows = 6,
}: {
  variant: "kpis" | "chart" | "table" | "grid" | "control";
  label: string;
  /** Table rows to reserve, so the loaded list lands where the skeleton stood. */
  rows?: number;
}) {
  return (
    <div role="status" aria-live="polite" aria-label={label} className="flex flex-col gap-4">
      {variant === "control" && <Skeleton className="h-16 w-60 rounded-md" />}
      {variant === "kpis" && (
        <div className={cardGridStyles}>
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <Skeleton key={index} className="h-28 rounded-xl" />
          ))}
        </div>
      )}
      {variant === "chart" && <Skeleton className="h-72 rounded-xl" />}
      {variant === "table" && (
        <div className="flex flex-col gap-2">
          {Array.from({ length: rows }, (_, index) => (
            <Skeleton key={index} className="h-10 rounded-md" />
          ))}
        </div>
      )}
      {variant === "grid" && (
        <div className={cardGridStyles}>
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <Skeleton key={index} className="h-64 rounded-xl" />
          ))}
        </div>
      )}
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** `warning` is for something the viewer can correct in the controls above; `error` is for a failure they cannot. */
type Tone = "neutral" | "warning" | "error";

function StateFrame({
  icon,
  title,
  children,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  tone: Tone;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-start gap-2 rounded-xl border p-6 text-sm",
        tone === "error" && "border-destructive/40 bg-destructive/5",
        tone === "warning" && "border-warning/40 bg-warning-soft/50",
        tone === "neutral" && "border-dashed bg-card",
      )}
    >
      <div className="flex items-center gap-2 font-medium">
        {/* The icon takes the tone's color, so callers never pick it. */}
        <span className={cn("flex", tone === "error" && "text-destructive", tone === "warning" && "text-warning")}>
          {icon}
        </span>
        <span>{title}</span>
      </div>
      {children && <div className="max-w-prose text-muted-foreground">{children}</div>}
    </div>
  );
}

/** `title` names a state that is not an empty result, such as a choice the report still needs. */
export function EmptyState({
  message,
  title = "No data",
  action,
}: {
  message: string;
  title?: string;
  /** The way out: a link that widens or clears the filter that produced the empty result. */
  action?: { href: string; label: string };
}) {
  return (
    <StateFrame icon={<Inbox className="size-4" aria-hidden />} title={title} tone="neutral">
      <p>{message}</p>
      {action && (
        <Link
          prefetch={false}
          href={action.href}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-3")}
        >
          {action.label}
        </Link>
      )}
    </StateFrame>
  );
}

export function ErrorState({
  title,
  remedy,
  detail,
  requestId,
  tone = "error",
}: {
  title: string;
  remedy: string;
  detail?: string | null;
  requestId?: string | null;
  /** `warning` for a request the viewer can fix in the controls (a bad link), `error` for a failed load. */
  tone?: Exclude<Tone, "neutral">;
}) {
  return (
    <div role="alert" data-slot="data-error" data-sm-failure="v1:section">
      <StateFrame icon={<AlertTriangle className="size-4" aria-hidden />} title={title} tone={tone}>
        <p>{remedy}</p>
        <SupportCode requestId={requestId} />
        {detail && (
          <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">{detail}</pre>
        )}
      </StateFrame>
    </div>
  );
}

/**
 * A warehouse failure in the state that explains it: the incompatible-schema
 * state when it names the column, otherwise its title, remedy, support code
 * and detail.
 */
export function WarehouseErrorState({ error }: { error: WarehouseError }) {
  if (error.kind === "incompatible_schema" && error.relation && error.column)
    return <IncompatibleState relation={error.relation} column={error.column} />;
  return <ErrorState title={error.title} remedy={error.remedy} detail={error.detail} requestId={error.requestId} />;
}

function IncompatibleState({ relation, column }: { relation: string; column: string }) {
  return (
    <div role="alert" data-slot="data-error" data-sm-failure="v1:schema">
      <StateFrame
        icon={<FileWarning className="size-4" aria-hidden />}
        title="The data no longer matches this view"
        tone="error"
      >
        <p>
          Column <code className="font-mono">{column}</code> in <code className="font-mono">{relation}</code> is missing
          or has a different type. Inspect it with <code className="font-mono">pnpm schema {relation}</code> and update
          the view&apos;s row schema.
        </p>
      </StateFrame>
    </div>
  );
}
