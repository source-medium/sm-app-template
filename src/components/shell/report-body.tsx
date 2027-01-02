import { Suspense, type ReactNode } from "react";

/**
 * The report body, and what takes its place once the server confirms the whole
 * view is missing. The body never waits for that check: a section with rows
 * proves the store has data, and one that is empty or failed waits for it
 * itself (DataRegion). The notice comes first in the page so it can hide the
 * body without remounting it.
 */
export function ReportBody({ miss, children }: { miss: Promise<ReactNode>; children: ReactNode }) {
  return (
    <>
      <Suspense fallback={null}>
        <MissingNotice miss={miss} />
      </Suspense>
      <div className="flex flex-col gap-4 peer-data-report-missing:hidden">{children}</div>
    </>
  );
}

async function MissingNotice({ miss }: { miss: Promise<ReactNode> }) {
  const notice = await miss;
  return notice ? (
    <div data-report-missing="" className="peer flex flex-col gap-4">
      {notice}
    </div>
  ) : null;
}
