import { appProviders } from "@/components/test-support";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { AttachmentList } = await import("./attachment-list");

afterEach(cleanup);

test("Markdown attachments load only on Preview and keep downloading as a separate action", async () => {
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "viewer" },
  });
  const load = mock(async () => ({
    text: "# Release notes\n\nRead **before shipping**.",
    truncated: true,
  }));
  const view = render(
    <Providers>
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
    </Providers>,
  );
  try {
    expect(load).not.toHaveBeenCalled();
    const link = view.getByRole("link", { name: "Preview notes.md" });
    expect(link.hasAttribute("download")).toBe(false);
    expect(view.getByRole("link", { name: "Download notes.md" }).getAttribute("href")).toBe(
      "/download",
    );
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(view.queryByRole("dialog")).toBeNull();
    fireEvent.click(link);
    const dialog = within(await view.findByRole("dialog"));
    expect(await dialog.findByRole("heading", { name: "Release notes" })).toBeTruthy();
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
