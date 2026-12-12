import { cookies } from "next/headers";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { requireViewer } from "@/lib/auth/require-viewer";
import { loadStores, resolveReportStore } from "@/lib/data/stores.server";
import { single, type SearchParams } from "@/lib/filters";
import { loadModuleAvailability } from "@/lib/data/module-readiness.server";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

export default async function Navigation({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await requireViewer();
  const params = await searchParams;
  const store = single(params, "store");
  return (
    <AppSidebar
      // Never awaited here: the sidebar renders at once and moves reports to "Needs data" when this resolves.
      missing={resolveReportStore(store)
        .then(async (resolved) =>
          resolved.status === "no_store"
            ? {}
            : (await loadModuleAvailability(resolved.storeId, undefined, single(params, "scope") === "all")).missing,
        )
        .catch(() => ({}))}
      fixedStore={access.storeId !== null}
      storeCount={loadStores().then(
        (stores) => stores.length,
        () => null,
      )}
      sample={access.mode === "sample"}
      theme={parseTheme((await cookies()).get(THEME_COOKIE)?.value)}
    />
  );
}
