import { ArrowUpRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

/** The store connector action shared by missing reports and their template cards. */
export function ConnectDataLink({
  href,
  dataNeeded = "Store data",
  compact = false,
}: {
  href: string;
  dataNeeded?: string;
  compact?: boolean;
}) {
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
      Connect {dataNeeded.toLowerCase()} <ArrowUpRight aria-hidden="true" className="size-4" />
    </a>
  );
}
