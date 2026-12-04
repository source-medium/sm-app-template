import { notFound, redirect } from "next/navigation";
import { appConfig } from "@/app.config";

/**
 * The home page is the first navigation entry, so removing any one view never leaves "/" broken.
 * It sits outside the (app) group on purpose: there the shell resolves the viewer and the
 * navigation reads every report's availability before this redirect could leave, 3 to 4
 * seconds in production (2026-12); under the root layout alone it answers at once, and the
 * entry it opens runs the shell and its checks.
 */
export default function Home() {
  const first = appConfig.nav[0];
  if (!first) notFound();
  redirect(first.href);
}
