import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { appConfig } from "@/app.config";
import { ReportPage } from "@/components/shell/report-page";
import { LoadingState } from "@/components/patterns/data-states";
import { ConnectDataLink } from "@/components/patterns/connect-data-link";
import { SectionHeader } from "@/components/patterns/section-header";
import { Card, CardContent, cardGridStyles } from "@/components/ui/card";
import { requireViewer } from "@/lib/auth/require-viewer";
import { loadStores } from "@/lib/data/stores.server";
import type { SearchParams } from "@/lib/filters";
import {
  PRESET_GROUPS,
  PRESET_RELATIONS,
  PRESETS,
  offeredPresets,
  presetHref,
  presetReadiness,
  type Readiness,
} from "./presets";
import { storeSourcesHref } from "@/lib/data/store-sources.server";
import { loadModuleAvailability } from "@/lib/data/module-readiness.server";
import { getPresetSources } from "./queries";

export const metadata: Metadata = { title: "Templates" };

const READINESS_LABEL: Record<Readiness["state"], string> = {
  ready: "Required data available",
  limited: "Limited",
  unavailable: "Unavailable",
  unknown: "Availability unknown",
};

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  return (
    <ReportPage
      title="Templates"
      description="Starting points for common questions. Each opens a report already set up to answer it."
      pathname="/templates"
      params={params}
      dates={false}
      sources={PRESET_RELATIONS.map((relation) => ({
        relation,
        scope:
          "Template availability for the selected store. The selected reporting period can still have no activity.",
      }))}
    >
      {({ filters }) => (
        <Suspense
          key={filters.storeId}
          fallback={<LoadingState variant="grid" label="Checking which templates are ready" />}
        >
          <PresetList storeId={filters.storeId} />
        </Suspense>
      )}
    </ReportPage>
  );
}

async function PresetList({ storeId }: { storeId: string }) {
  const access = await requireViewer({ storeId });
  const [availability, metadata, storeCount] = await Promise.all([
    loadModuleAvailability(storeId),
    getPresetSources(storeId),
    // A fixed-store deployment has one store; otherwise the request's cached list, or unknown.
    access.storeId !== null
      ? 1
      : loadStores().then(
          (stores) => stores.length,
          () => null,
        ),
  ]);
  const sourcesHref = storeSourcesHref(storeId, access);
  const presets = offeredPresets(PRESETS, { routes: appConfig.nav.map((item) => item.href), storeCount });
  const reports = appConfig.nav.filter(
    (item) =>
      (item.requirement || item.sections) &&
      (item.scope !== "all-stores" || (storeCount !== 1 && access.storeId === null)),
  );
  function connectionLabel(route: string, target: string, reportLabel?: string) {
    if (target === route || availability.missing[route]) return reportLabel;
    return availability.missingSources?.[target] ?? reportLabel;
  }
  const operations = new Map(
    presets.filter((preset) => preset.group === "Operations").map((preset) => [preset.route, preset]),
  );
  return (
    <div className="flex flex-col gap-8">
      {["Operations templates", "Needs data", "Reports"].map((group) => {
        const items = reports.filter(
          (item) =>
            group ===
            (availability.missing[item.href]
              ? "Needs data"
              : operations.has(item.href)
                ? "Operations templates"
                : "Reports"),
        );
        if (!items.length) return null;
        return (
          <section key={group} aria-label={group} className="flex flex-col gap-3">
            <SectionHeader title={group} />
            <ul className={group === "Reports" ? cardGridStyles + " max-sm:grid-cols-2" : cardGridStyles}>
              {items.map((item) => {
                const preset = operations.get(item.href);
                const target = preset?.hash ? item.href + "#" + preset.hash : item.href;
                const missingKey = availability.missing[item.href] ? item.href : target;
                const reason = availability.missing[missingKey];
                const partial = Object.keys(item.sections ?? {}).some(
                  (key) => availability.missing[item.href + "#" + key],
                );
                const unconfirmed = availability.unknown.includes(item.href) || availability.unknown.includes(target);
                const readiness = reason ? "unavailable" : unconfirmed ? "unknown" : partial ? "limited" : "ready";
                return (
                  <li key={item.href} className="min-w-0">
                    <Card
                      className="h-full py-0"
                      data-preset={preset?.id}
                      data-readiness={preset ? readiness : undefined}
                    >
                      <CardContent className="flex h-full flex-col gap-2 p-4">
                        <h3 className="flex items-center gap-2 font-medium">
                          <item.icon aria-hidden="true" className="size-4 text-muted-foreground" />
                          <Link
                            prefetch={false}
                            href={item.href + "?" + new URLSearchParams({ store: storeId })}
                            className="underline-offset-4 hover:underline"
                          >
                            {item.label}
                          </Link>
                        </h3>
                        {preset && !reason && (
                          <>
                            <Link
                              prefetch={false}
                              href={presetHref(preset, storeId)}
                              className="w-fit font-medium underline-offset-4 hover:underline"
                            >
                              {preset.question}
                            </Link>
                            <p className="text-sm leading-relaxed text-muted-foreground">{preset.opens}</p>
                          </>
                        )}
                        {reason ? (
                          <>
                            <p className="text-sm text-muted-foreground">{reason}</p>
                            {sourcesHref && (
                              <ConnectDataLink
                                href={sourcesHref}
                                dataNeeded={connectionLabel(item.href, missingKey, item.dataNeeded)}
                                compact
                              />
                            )}
                          </>
                        ) : (
                          (preset || partial || unconfirmed) && (
                            <p
                              className={
                                readiness === "ready" && !partial
                                  ? "mt-auto text-xs text-muted-foreground"
                                  : "mt-auto text-sm font-medium"
                              }
                            >
                              {partial ? "Some sections need data." : READINESS_LABEL[readiness]}
                            </p>
                          )
                        )}
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {PRESET_GROUPS.map((group) => {
        const items = presets.filter((preset) => preset.group === group && !operations.has(preset.route));
        if (!items.length) return null;
        const heading = `templates-${group.toLowerCase()}`;
        return (
          <section key={group} aria-labelledby={heading} className="flex flex-col gap-3">
            <SectionHeader id={heading} title={group} />
            <ul aria-label={`${group} templates`} className={cardGridStyles}>
              {items.map((preset) => {
                const key = preset.params.view ? preset.route + "#" + preset.params.view : preset.route;
                const missing = availability.missing[key] ?? availability.missing[preset.route];
                const readiness = missing
                  ? { state: "unavailable" as const, reason: missing }
                  : availability.unknown.includes(key)
                    ? { state: "unknown" as const, reason: "Source coverage is unconfirmed." }
                    : presetReadiness(preset, metadata);
                return (
                  <li key={preset.id} className="min-w-0">
                    <Card className="h-full py-0" data-preset={preset.id} data-readiness={readiness.state}>
                      <CardContent className="flex h-full flex-col gap-2 p-4">
                        <h3 className="font-medium">
                          {/* Opening a report with no rows for this store would only show a blank page. */}
                          {readiness.state === "unavailable" ? (
                            preset.question
                          ) : (
                            <Link
                              prefetch={false}
                              href={presetHref(preset, storeId)}
                              className="underline-offset-4 hover:underline"
                            >
                              {preset.question}
                            </Link>
                          )}
                        </h3>
                        <p className="text-sm text-muted-foreground">{preset.opens}</p>
                        <p className="mt-auto text-sm">
                          <span
                            className={readiness.state === "ready" ? "text-xs text-muted-foreground" : "font-medium"}
                          >
                            {READINESS_LABEL[readiness.state]}
                          </span>
                          {readiness.state !== "ready" && (
                            <span className="text-muted-foreground">: {readiness.reason}</span>
                          )}
                        </p>
                        {readiness.state === "unavailable" && sourcesHref && (
                          <ConnectDataLink
                            href={sourcesHref}
                            dataNeeded={connectionLabel(
                              preset.route,
                              key,
                              appConfig.nav.find((item) => item.href === preset.route)?.dataNeeded,
                            )}
                            compact
                          />
                        )}
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
