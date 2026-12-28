import { useId } from "react";
import Database from "lucide-react/icons/database";
import Store from "lucide-react/icons/store";
import { appConfig } from "@/app.config";
import { ConnectDataLink } from "@/components/patterns/connect-data-link";

export function MissingModule({
  pathname,
  storeName,
  reason,
  heading,
  dataNeeded,
  sample,
  sourcesHref,
}: {
  pathname: string;
  storeName: string;
  reason: string;
  heading?: string;
  dataNeeded?: string;
  sample: boolean;
  sourcesHref: string | null;
}) {
  const id = useId();
  const report = appConfig.nav.find((item) => item.href === pathname);
  const source = dataNeeded ? appConfig.nav.find((item) => item.dataNeeded === dataNeeded) : report;
  const Icon = source?.icon ?? Database;
  const StatusHeading = heading ? "h3" : "h2";
  return (
    <>
      {heading && <h2 className="mb-2 text-lg font-semibold">{heading}</h2>}
      <section aria-labelledby={id} className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:gap-5 sm:p-7">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning">
            <Icon aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            {!heading && <p className="mb-1 text-xs font-medium text-muted-foreground">{storeName}</p>}
            <StatusHeading id={id} className={heading ? "text-sm font-medium" : "text-lg font-semibold tracking-tight"}>
              {dataNeeded || report?.dataNeeded
                ? (dataNeeded ?? report?.dataNeeded) + " is missing"
                : "This report needs data"}
            </StatusHeading>
            <p className="mt-2 max-w-prose text-sm leading-relaxed break-words text-muted-foreground">{reason}</p>
          </div>
        </div>
        {sourcesHref && (
          <div className="flex flex-wrap items-center justify-between gap-4 border-t bg-muted/30 px-5 py-4 sm:px-7">
            <div className="flex items-start gap-3">
              <Store aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">Store data sources</p>
                <p className="mt-0.5 text-sm">
                  {sample
                    ? "Choose your store in the SourceMedium workspace to connect a source."
                    : `Check which sources supply data for ${storeName}.`}
                </p>
              </div>
            </div>
            <ConnectDataLink href={sourcesHref} />
          </div>
        )}
      </section>
    </>
  );
}
