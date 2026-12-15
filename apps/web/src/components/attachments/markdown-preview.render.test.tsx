import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AttachmentList } from "./attachment-list";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "viewer" }),
}));

afterEach(cleanup);

test("Markdown attachments load only on Preview and keep downloading as a separate action", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const load = mock(async () => ({
    text: "# Release notes\n\nRead **before shipping**.",
    truncated: true,
  }));
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <AttachmentList
          attachments={[
            {
              id: "attachment",
              fileId: "file",
              position: 0,
              filename: "notes.md",
              contentType: "application/octet-stream",
              size: 500_000,
            },
          ]}
          href={() => "/download"}
          playbackHref={() => "/playback"}
          loadTextPreview={load}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    expect(load).not.toHaveBeenCalled();
    const link = view.getByRole("link", { name: "Preview notes.md" });
    expect(link.hasAttribute("download")).toBe(false);
    expect(view.getByRole("link", { name: "Download notes.md" }).getAttribute("href")).toBe(
      "/download",
    );
    fireEvent.click(link);
    const dialog = within(await view.findByRole("dialog"));
    expect(await dialog.findByRole("heading", { name: "Release notes" })).toBeTruthy();
    expect(dialog.getByText("before shipping").tagName).toBe("STRONG");
    expect(dialog.getByText("Preview truncated. Download the full file.")).toBeTruthy();
    expect(dialog.getByRole("link", { name: "Download" }).getAttribute("href")).toBe("/download");
    expect(load).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog.getByRole("button", { name: "Close attachment viewer" }));
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
  } finally {
    view.unmount();
    client.clear();
  }
});
