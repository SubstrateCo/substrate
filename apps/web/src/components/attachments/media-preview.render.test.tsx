import "@/components/test-support";
import type { Attachment } from "@substrate/contracts/files/attachments";

import { StrictMode } from "react";

import { AttachmentList } from "./attachment-list";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

afterEach(cleanup);

test.each([
  ["audio", "audio/mpeg"],
  ["video", "video/mp4"],
] as const)(
  "%s attachments use the playback URL, retain downloads, and release the player on close",
  async (kind, contentType) => {
    const attachment: Attachment = {
      id: crypto.randomUUID(),
      fileId: crypto.randomUUID(),
      position: 0,
      filename: "recording",
      contentType,
      size: 100,
    };
    const view = render(
      <StrictMode>
        <TooltipProvider>
          <AttachmentList
            attachments={[attachment]}
            href={() => "/download"}
            playbackHref={() => "/playback"}
          />
        </TooltipProvider>
      </StrictMode>,
    );
    expect(view.queryByLabelText("recording")).toBeNull();
    fireEvent.click(view.getByRole("link", { name: "Play recording" }));
    const dialog = await view.findByRole("dialog");
    const player = within(dialog).getByLabelText("recording");
    expect(player.tagName.toLowerCase()).toBe(kind);
    expect(player.getAttribute("src")).toBe("/playback");
    const pause = mock(() => {});
    Object.assign(player, { pause, load: () => {} });
    expect(within(dialog).getByRole("link", { name: "Download" }).getAttribute("href")).toBe(
      "/download",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Close attachment viewer" }));
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(player.isConnected).toBe(false);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(player.hasAttribute("src")).toBe(false);
  },
);
