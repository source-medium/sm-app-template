/** Owner tooling only. This file never enters the reporting app's runtime. */
import { z } from "zod";

const hostedURL = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/"
    );
  }, "Use an HTTPS origin without credentials, a path or a query.");
const buildURL = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
  });
const target = z.object({ url: hostedURL.nullable(), buildURL: buildURL.nullable() }).strict();
export const SetupPlan = z
  .object({
    version: z.literal(1),
    auth: z.enum(["access", "basic"]).nullable(),
    data: z.enum(["sample", "live"]),
    workspace: z.string().min(1).max(200).nullable().default(null),
    viewers: z.array(z.email()).max(100).default([]),
    production: target,
    preview: target,
  })
  .strict();
export type SetupPlan = z.output<typeof SetupPlan>;
export const EMPTY_PLAN: SetupPlan = {
  version: 1,
  auth: null,
  data: "sample",
  workspace: null,
  viewers: [],
  production: { url: null, buildURL: null },
  preview: { url: null, buildURL: null },
};

export function readWorkerConfig(text: string): {
  name: string;
  vars?: Record<string, string>;
  warehouseSignIn?: unknown;
} {
  const result = z
    .object({
      name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
      vars: z.record(z.string(), z.string()).optional(),
    })
    .passthrough()
    .parse(JSON.parse(text));
  return result;
}

/**
 * What live intent still lacks: a sign-in choice, and root vars.APP_REQUIRE_LIVE=true
 * in `worker` (worker-settings.json; lacking when not given). Sample intent lacks neither.
 */
export function liveIntentGaps(
  plan: Pick<SetupPlan, "data" | "auth">,
  worker?: { vars?: Record<string, string> },
): { auth: boolean; requireLive: boolean } {
  const live = plan.data === "live";
  return { auth: live && !plan.auth, requireLive: live && worker?.vars?.APP_REQUIRE_LIVE !== "true" };
}

/** Runs one git command in the checkout and returns its trimmed output; throws when git fails. */
type GitRunner = (args: string[]) => string;

/**
 * Whether HEAD is on the remote branch the current branch tracks. The remote
 * is the branch's own upstream, never a fixed name: the Artifacts setup
 * (docs/cloud.md) keeps `origin` as the upstream template and pushes the
 * customer's code to `cloudflare`. Without an upstream the answer is unknown,
 * not unpushed.
 */
export function sourcePushStatus(git: GitRunner): { head: string | null; line: string } {
  let head: string;
  try {
    head = git(["rev-parse", "HEAD"]);
  } catch {
    return { head: null, line: "Source: remote push status unavailable." };
  }
  const source = `Source: ${head.slice(0, 12)}`;
  try {
    let branch: string;
    try {
      branch = git(["symbolic-ref", "-q", "HEAD"]);
    } catch {
      return { head, line: `${source}; detached HEAD, so push status is unknown.` };
    }
    const [remote, remoteRef] = git([
      "for-each-ref",
      "--format=%(upstream:remotename) %(upstream:remoteref)",
      branch,
    ]).split(" ");
    if (!remote || !remoteRef)
      return {
        head,
        line: `${source}; this branch tracks no remote branch, so push status is unknown. Push it with git push -u <remote> <branch>.`,
      };
    const target = `${remote}/${remoteRef.replace(/^refs\/heads\//, "")}`;
    const pushed = git(["ls-remote", remote, remoteRef]).split(/\s/)[0];
    return { head, line: `${source} ${pushed === head ? `pushed to ${target}` : `not confirmed on ${target}`}.` };
  } catch {
    return { head, line: `${source}; remote push status unavailable.` };
  }
}

/** Setup changes only the production live requirement. */
export function requireProductionLive(text: string): string {
  const config = readWorkerConfig(text);
  if (config.vars?.APP_REQUIRE_LIVE === "true") return text;
  return JSON.stringify({ ...config, vars: { ...config.vars, APP_REQUIRE_LIVE: "true" } }, null, 2) + "\n";
}

export function credentialInstructions(
  auth: SetupPlan["auth"],
  target: "local" | "preview" | "production",
  worker: string,
  /** The production Worker reads with no key (docs/connect.md#connect-without-a-key). */
  keyless = false,
): string[] {
  const where =
    target === "local"
      ? ".env.local (Development app)"
      : target === "preview"
        ? `${worker}-preview → Settings → Previews Base (Development app)`
        : `${worker} → Settings → Variables and Secrets (Production app)`;
  if (!auth && target !== "local")
    return ["Choose --auth access or basic with pnpm app:setup plan before entering hosted credentials."];
  return [
    `Private entry: ${where}.`,
    ...(keyless && target === "production"
      ? [
          "This app reads without a key, so it needs no SM_CONNECTION.",
          auth === "access"
            ? "Set CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD from your Access application in worker-settings.json. Remove APP_BASIC_AUTH if present."
            : "Make up APP_BASIC_AUTH yourself, as user:password with a password of 24 to 128 letters, digits, - or _. Add it as an encrypted secret.",
        ]
      : auth === "access" && target !== "local"
        ? [
            "Add SM_CONNECTION as an encrypted secret, using only its value from the issued block.",
            "Set CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD from your Access application in worker-settings.json. Remove APP_BASIC_AUTH if present.",
            "Do not paste the whole issued block: its shared password conflicts with Access.",
          ]
        : ["Enter SM_CONNECTION and APP_BASIC_AUTH privately from the issued block."]),
    ...(target !== "local"
      ? ["Save and deploy. Existing previews need their own settings updated or a newly created preview."]
      : []),
    "Never paste a configuration block into chat. Run Connection after signing in; configuration alone is not verification.",
  ];
}
