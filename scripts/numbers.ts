/**
 * Maintainer check: print the numbers this app shows, for SourceMedium's
 * release check to compare with the catalog's definitions. It judges nothing.
 *
 *   pnpm --silent numbers < request.json
 *
 * Serves the app on this computer as your own gcloud login (docs/local-preview.md)
 * and reads the same exports a person downloads. The output holds real
 * figures: keep a customer warehouse's out of issues and pull requests.
 */
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { appConfig } from "../app.config";
import {
  exportPath,
  numbersFrom,
  REPORTS,
  skipped,
  type NumbersRequest,
  type ShownList,
  type ShownNumber,
} from "./lib/numbers";
import { sampleEnvironment } from "./lib/sample-env";
import { startServer } from "./lib/test-server";

const ROOT = join(import.meta.dirname, "..");
const AT_ONCE = 4;

/** A port nothing else uses, so checks of two checkouts at once never read each other's app. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

async function main(): Promise<void> {
  const { version, store, warehouse, windows, channels } = JSON.parse(readFileSync(0, "utf8")) as NumbersRequest;
  if (version !== 1) throw new Error("Unknown request version");
  const jobs = REPORTS.flatMap((report) =>
    windows.flatMap((window) =>
      (report.allChannels ? [null] : channels).map((channel) => ({ report, window, channel })),
    ),
  );
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const starting = startServer(
    join(ROOT, "scripts/managed-node.mjs"),
    ["next", "dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        // Blanks keep this checkout's own .env.local out of the run.
        ...sampleEnvironment,
        SM_HOSTING: "local-gcloud",
        BIGQUERY_JOB_PROJECT_ID: warehouse.project,
        BIGQUERY_LOCATION: "US",
        SM_DATA_PROJECT_ID: warehouse.project,
        SM_TRANSFORMED_DATASET_ID: warehouse.transformed,
        SM_METADATA_DATASET_ID: warehouse.metadata,
      },
      healthUrl: `${origin}/healthz`,
    },
  ).catch((error: Error) => {
    throw new Error(
      `${error.message} If pnpm dev is open in this checkout, stop it first: Next.js runs one at a time.`,
    );
  });
  // The server has its own process group, so ending this script would leave it running.
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      void starting.then((server) => server.stop()).finally(() => process.exit(1));
    });
  const server = await starting;
  try {
    const numbers: ShownNumber[] = [];
    const lists: ShownList[] = [];
    // One span for the whole run, so the check reads two snapshots rather than two an export.
    const read_from = new Date().toISOString();
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const { report, window, channel } = job;
          const response = await fetch(origin + exportPath(report, store, window, channel), {
            signal: AbortSignal.timeout(120_000),
          });
          const body = await response.text();
          if (!response.ok) throw new Error(`${report.name} answered ${response.status}: ${body.slice(0, 300)}`);
          const shown = numbersFrom(report, body, store, window, channel);
          numbers.push(...shown.numbers);
          lists.push(...shown.lists);
        }
      }),
    );
    const read_to = new Date().toISOString();
    console.log(
      JSON.stringify({
        version: 1,
        numbers: numbers.map((number) => ({ ...number, read_from, read_to })),
        lists: lists.map((list) => ({ ...list, read_from, read_to })),
        skipped: skipped(appConfig.nav.map((item) => item.href)),
      }),
    );
  } finally {
    await server.stop();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The numbers could not be read.");
  process.exitCode = 1;
});
