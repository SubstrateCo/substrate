import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AudioAttachment } from "./audio-attachment";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

const transcript = "Review the recording.\n\n".repeat(80) + "Final decision: ship.";

function renderNote() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <AudioAttachment
          attachment={{
            id: "note",
            fileId: "file",
            filename: "Voice note 1.webm",
            contentType: "audio/webm",
            size: 1024,
            position: 0,
            transcription: {
              id: "transcript",
              provider: "hex",
              requestedAt: "2026-01-01T00:00:00Z",
              status: "completed",
              text: transcript,
            },
          }}
          href="/note"
          playbackHref="/note"
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

test("voice notes toggle the entire transcript inline and remember the choice for later notes", () => {
  const view = renderNote();
  const toggle = view.getByRole("button", { name: "Show transcript" });
  expect(view.queryByText(/Review the recording/)).toBeNull();
  const audio = view.container.querySelector("audio")!;
  Object.defineProperties(audio, {
    duration: { value: 85 },
    currentTime: { value: 28, writable: true },
  });
  fireEvent.loadedMetadata(audio);
  fireEvent.click(toggle);
  expect(view.getByText(/Final decision/).textContent).toBe(transcript);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(view.getByRole("slider"), { key: "End" });
  expect(audio.currentTime).toBe(85);
  view.unmount();
  const next = renderNote();
  expect(next.getByText(/Final decision/).textContent).toBe(transcript);
  fireEvent.click(next.getByRole("button", { name: "Hide transcript" }));
  expect(next.queryByText(/Review the recording/)).toBeNull();
});

test("the audio menu opens the full transcript without expanding the note", async () => {
  const view = renderNote();
  fireEvent.keyDown(view.getByRole("button", { name: "Audio actions" }), { key: "Enter" });
  fireEvent.click(await view.findByRole("menuitem", { name: "Open full transcript" }));
  const dialog = await view.findByRole("dialog");
  expect(within(dialog).getByText(/Final decision/).textContent).toBe(transcript);
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(view.queryByText(/Review the recording/)).toBeNull();
});
