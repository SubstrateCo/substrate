import "@/components/test-support";
import { StrictMode } from "react";

import { AudioPlayer } from "./audio-player";
import { TooltipProvider } from "@/components/ui/tooltip";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

afterEach(cleanup);

test("audio keeps its source when React reattaches the player", () => {
  const view = render(
    <StrictMode>
      <TooltipProvider>
        <AudioPlayer src="/note.wav" filename="note.wav" onError={() => {}} />
      </TooltipProvider>
    </StrictMode>,
  );
  expect(view.container.querySelector("audio")?.getAttribute("src")).toBe("/note.wav");
});

test("themed audio controls play, pause and seek the actual media element and release it on removal", async () => {
  const view = render(
    <TooltipProvider>
      <AudioPlayer src="/note.wav" filename="note.wav" onError={() => {}} />
    </TooltipProvider>,
  );
  const audio = view.container.querySelector("audio")!;
  const play = mock(async () => {
    Object.defineProperty(audio, "paused", { value: false, configurable: true });
    fireEvent.play(audio);
  });
  const pause = mock(() => {
    Object.defineProperty(audio, "paused", { value: true, configurable: true });
    fireEvent.pause(audio);
  });
  Object.defineProperties(audio, {
    play: { value: play },
    pause: { value: pause },
    load: { value: () => {} },
    duration: { value: 45 },
    currentTime: { value: 0, writable: true },
  });
  fireEvent.loadedMetadata(audio);
  expect(view.getByText("0:00 / 0:45")).toBeTruthy();
  await act(async () => fireEvent.click(view.getByRole("button", { name: "Play note.wav" })));
  expect(play).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole("button", { name: "Pause note.wav" }));
  expect(pause).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(view.getByRole("slider", { name: "Seek note.wav" }), { key: "End" });
  expect(audio.currentTime).toBe(45);
  view.unmount();
  expect(pause).toHaveBeenCalledTimes(2);
  expect(audio.getAttribute("src")).toBeNull();
});
