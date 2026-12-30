import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getNonce, setNonce } from "get-nonce";
import { expect, it, vi } from "vitest";
import { AgentPrompt } from "@/components/shell/agent-prompt";
import { SidebarProvider } from "@/components/ui/sidebar";
import { HOSTED_CODE_GUIDE } from "@/lib/agent-prompt";

function open(props: Partial<Parameters<typeof AgentPrompt>[0]>) {
  render(
    <main>
      <AgentPrompt mode="live" build="test" {...props} />
    </main>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Vibe code" }));
  return screen.getByRole("dialog", { name: "Vibe code" });
}

it("tells a template-hosted app's viewer to get the code first, with the setup steps and the guide", () => {
  const dialog = open({ hosting: "sourcemedium", codeSource: "template" });
  const steps = within(dialog).getByRole("region", { name: "This version runs the standard template" });
  expect(dialog).toHaveTextContent("you publish it to your team when you like it");
  expect(steps).toHaveTextContent("in your own GitHub instead");
  expect(steps).toHaveTextContent("Customize the code");
  expect(steps).toHaveTextContent("Create repository");
  expect(within(steps).getByRole("link", { name: "How changing a hosted app works" })).toHaveAttribute(
    "href",
    HOSTED_CODE_GUIDE,
  );
});

it("offers the same steps as a fallback when the deploy did not say where the code came from", () => {
  const dialog = open({ hosting: "sourcemedium", codeSource: null });
  expect(within(dialog).getByRole("region", { name: "No copy of this app's code yet?" })).toBeVisible();
});

it("keeps the steps out of an app built from its own repository, and out of self-hosted apps", () => {
  const dialog = open({ hosting: "sourcemedium", codeSource: "repository" });
  expect(within(dialog).queryByText("Customize the code")).toBeNull();
  expect(dialog).toHaveTextContent("work in this app's own copy of its code");
});

it("shows no hosted steps for a self-hosted or sample app", () => {
  const dialog = open({});
  expect(within(dialog).queryByText("Customize the code")).toBeNull();
  expect(dialog).toHaveTextContent("Prepare a request for Codex, Claude Code, or your coding agent.");
});

it("prioritizes private editing over optional GitHub setup and keeps questions read-only", () => {
  const dialog = within(
    open({
      hosting: "sourcemedium",
      codeSource: "template",
      appId: "0b2c3d4e-0000-4000-8000-000000000002",
    }),
  );
  const help = dialog.getByText(/Approve private editing/);
  expect(help).toHaveTextContent("chat or coding agent");
  expect(help).toHaveTextContent("private preview");
  expect(help).toHaveTextContent("reply “Continue”");
  const github = dialog.getByText("Using your own GitHub repository?");
  expect(dialog.getByText("Customize the code")).not.toBeVisible();
  fireEvent.click(github);
  expect(dialog.getByText("Customize the code")).toBeVisible();
  fireEvent.change(dialog.getByLabelText("What do you need?"), { target: { value: "ask" } });
  expect(dialog.queryByText(/Approve private editing/)).toBeNull();
  expect(dialog.queryByText("Customize the code")).toBeNull();
  expect(dialog.getByLabelText<HTMLTextAreaElement>("Prompt").value).not.toMatch(/submit_changes|get_git_access/);
});

it("copies both editing paths with the originating app and drops both when switching to a question", async () => {
  const appId = "0b2c3d4e-0000-4000-8000-000000000002";
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  try {
    const dialog = within(open({ hosting: "sourcemedium", codeSource: "repository", appId }));
    fireEvent.change(dialog.getByLabelText("Your request"), { target: { value: "Change this preview" } });
    const preview = dialog.getByLabelText<HTMLTextAreaElement>("Prompt").value;
    expect(preview).toContain(`get_app({"app_id":"${appId}"})`);
    expect(preview).toContain("read_app");
    expect(preview).toContain("submit_changes");
    expect(preview).toContain("get_git_access");
    fireEvent.click(dialog.getByRole("button", { name: "Copy prompt" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(preview));
    fireEvent.change(dialog.getByLabelText("What do you need?"), { target: { value: "check" } });
    fireEvent.change(dialog.getByLabelText("Your request"), { target: { value: "Check this total" } });
    const question = dialog.getByLabelText<HTMLTextAreaElement>("Prompt").value;
    expect(question).toContain("Check this total");
    expect(question).not.toMatch(/read_app|submit_changes|get_git_access|consent_url/);
    fireEvent.click(dialog.getByRole("button", { name: "Copy prompt" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(question));
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the document nonce for the dialog's scroll-lock stylesheet", async () => {
  const script = document.createElement("script");
  script.nonce = "test-preview-nonce";
  document.head.append(script);
  try {
    open({ hosting: "sourcemedium", codeSource: "repository" });
    await waitFor(() => {
      const sheet = document.head.querySelector<HTMLStyleElement>("style[nonce]");
      expect(sheet?.nonce).toBe(script.nonce);
    });
  } finally {
    script.remove();
  }
});

it("propagates the document nonce from SidebarProvider even without Sheet mounted", () => {
  const script = document.createElement("script");
  script.nonce = "sidebar-preview-nonce";
  document.head.append(script);
  setNonce("");
  const matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("matchMedia", matchMedia);
  try {
    render(
      <SidebarProvider>
        <div>Report</div>
      </SidebarProvider>,
    );
    expect(getNonce()).toBe("sidebar-preview-nonce");
  } finally {
    vi.unstubAllGlobals();
    script.remove();
  }
});
