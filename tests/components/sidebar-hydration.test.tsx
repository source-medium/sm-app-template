/**
 * The sidebar wraps the report, and only the browser knows it is on a phone.
 * Learning that before the report can hydrate must not make React discard the
 * server's figures for the loading state.
 */
import { act, Suspense, use } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { afterEach, expect, it, vi } from "vitest";
import { Sidebar, SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function Report({ data }: { data: Promise<string> }) {
  return <p data-testid="report">{use(data)}</p>;
}

const page = (data: Promise<string>) => (
  <SidebarProvider>
    <Sidebar>Navigation</Sidebar>
    <SidebarInset>
      <Suspense fallback="Loading">
        <SidebarTrigger />
        <Report data={data} />
      </Suspense>
    </SidebarInset>
  </SidebarProvider>
);

it("keeps the server's report when the page turns out to be on a phone", async () => {
  let phone = false;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return phone;
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  const stream = await renderToReadableStream(page(Promise.resolve("Figures")));
  await stream.allReady;
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = await new Response(stream).text();
  const sent = container.querySelector('[data-testid="report"]');
  expect(sent).toHaveTextContent("Figures");

  // The report's HTML is here; the data React hydrates it with is still on its way.
  let arrive!: (value: string) => void;
  const data = new Promise<string>((resolve) => {
    arrive = resolve;
  });
  await act(async () => {
    root = hydrateRoot(container, page(data));
  });
  phone = true;
  await act(async () => listeners.forEach((listener) => listener()));
  // The phone sidebar is a closed sheet, so its links are gone.
  expect(container).not.toHaveTextContent("Navigation");
  expect(container).not.toHaveTextContent("Loading");
  await act(async () => arrive("Figures"));
  expect(container.querySelector('[data-testid="report"]')).toBe(sent);
});
