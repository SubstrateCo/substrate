import "@/components/test-support";
import { AudioAttachment } from "./audio-attachment";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

afterEach(() => mock.restore());

test("mobile PWA voice notes offer download without transcription", async () => {
  const match = globalThis.matchMedia.bind(globalThis);
  spyOn(globalThis, "matchMedia").mockImplementation((query) => {
    const list = match(query);
    return Object.defineProperty(list, "matches", {
      value: query === "(pointer: coarse)" || query === "(display-mode: standalone)",
    });
  });
  const view = render(
    <TooltipProvider>
      <AudioAttachment
        attachment={{
          id: "note",
          fileId: "file",
          filename: "Voice note 1.webm",
          contentType: "audio/webm",
          size: 1024,
          position: 0,
        }}
        href="/note"
        playbackHref="/note"
      />
    </TooltipProvider>,
  );
  fireEvent.keyDown(view.getByRole("button", { name: "Audio actions" }), { key: "Enter" });
  expect(await view.findByRole("menuitem", { name: "Download" })).toBeTruthy();
  expect(view.queryByRole("menuitem", { name: "Transcribe" })).toBeNull();
  fireEvent.keyDown(view.getByRole("menu"), { key: "Escape" });
  fireEvent.contextMenu(view.getByRole("region", { name: /Audio attachment/ }));
  expect(await view.findByRole("menuitem", { name: "Download" })).toBeTruthy();
  expect(view.queryByRole("menuitem", { name: "Transcribe" })).toBeNull();
});
