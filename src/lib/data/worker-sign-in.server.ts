/**
 * sm-app-template integration file. Template version: 0.1.0 (unreleased).
 *
 * Reading the warehouse with no key. The Worker's SM_WAREHOUSE binding
 * (cloudflare.config.ts) sends each request to Google signed in as the app's
 * read-only account. Cloudflare holds the short-lived token; this code never
 * sees one. Google accepts it only from the one deployed Worker SourceMedium
 * was asked to trust, so a preview or a local run has nothing to use.
 */
import "server-only";
import { WarehouseError } from "./warehouse-error";

/** The binding's name in cloudflare.config.ts. */
export const WAREHOUSE_BINDING = "SM_WAREHOUSE";

/**
 * Cloudflare's codes for a sign-in Google refused, before any request was sent
 * (developers.cloudflare.com/workers/configuration/federated-credentials/google-cloud/#error-codes).
 */
const REFUSED = /^(?:gcp_identity_provider_invalid|gcp_exchange_denied|gcp_impersonation_denied)\b/;

export const workerSignInFetch: typeof fetch = async (input, init) => {
  // Node owner tools return undefined for this workerd built-in.
  const workers = process.getBuiltinModule("cloudflare:workers") as { env: Record<string, unknown> } | undefined;
  const binding = workers?.env[WAREHOUSE_BINDING] as { fetch: typeof fetch } | undefined;
  if (typeof binding?.fetch !== "function") {
    throw new WarehouseError("worker_not_connected", { reason: "no_binding" });
  }
  let response: Response;
  try {
    response = await binding.fetch(input, init);
  } catch (error) {
    // The message names accounts, so only its code is kept.
    const code = REFUSED.exec(error instanceof Error ? error.message : "")?.[0];
    if (code) throw new WarehouseError("worker_not_connected", { reason: code });
    throw error;
  }
  // Just after access is revoked, Cloudflare can still hold a token that BigQuery itself refuses.
  if (response.status === 401) {
    await response.body?.cancel();
    throw new WarehouseError("worker_not_connected", { status: 401, reason: "token_refused" });
  }
  return response;
};
