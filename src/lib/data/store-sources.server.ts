import "server-only";
import { readConfig } from "@/lib/config/env.server";
import { isPublicDemoVisitor } from "@/lib/auth/authenticate";
import type { ViewerAccess } from "@/lib/auth/require-viewer";

export function storeSourcesHref(storeId: string, access: Pick<ViewerAccess, "mode" | "viewer">): string | null {
  if (isPublicDemoVisitor(access.viewer)) return null;
  const config = readConfig();
  const origin =
    config.status === "ok" && (config.mode === "managed" || config.mode === "managed-dev")
      ? config.managed.dataApiUrl
      : "https://urchin.sourcemedium.com";
  if (access.mode === "sample") return new URL("/app", origin).href;
  const url = new URL("/app/store-sources", origin);
  url.search = new URLSearchParams({ store: storeId }).toString();
  return url.href;
}
