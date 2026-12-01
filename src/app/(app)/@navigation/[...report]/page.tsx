import { cookies } from "next/headers";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { requireViewer } from "@/lib/auth/require-viewer";
import { loadStores, resolveReportStore } from "@/lib/data/stores.server";
import { single, type SearchParams } from "@/lib/filters";
import { loadModuleAvailability } from "@/lib/data/module-readiness.server";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

export default async function Navigation({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await requireViewer();
  const store = await resolveReportStore(single(await searchParams, "store"));
  const availability = store.status === "no_store" ? null : await loadModuleAvailability(store.storeId);
  return (
    <AppSidebar
      missing={availability?.missing}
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
