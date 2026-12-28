import ArrowUpRight from "lucide-react/icons/arrow-up-right";
import { buttonVariants } from "@/components/ui/button";

/**
 * The store's data sources page, shared by missing reports and the template
 * gallery. A merchant connects sources, not report data, so the label names one.
 */
export function ConnectDataLink({ href, compact = false }: { href: string; compact?: boolean }) {
  return (
    <a
      href={href}
      referrerPolicy="no-referrer"
      className={
        compact
          ? "inline-flex w-fit items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          : buttonVariants()
      }
    >
      Connect a data source <ArrowUpRight aria-hidden="true" className="size-4" />
    </a>
  );
}
