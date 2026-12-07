import type { MeetingMediaController } from "@substrate/contracts/meetings/media/controller";

import { renderCounter } from "@/components/test-support";
import { act, renderHook } from "@testing-library/react";
import { expect, jest, test } from "bun:test";

const { useIdleCallGuard } = await import("./idle-call");

test("a minute of audible audio samples renders the meeting 0 times after it starts", async () => {
  jest.useFakeTimers();
  let energy = 0;
  // Every 5 s sample is audible: the energy grows with the sample duration.
  const controller: Pick<MeetingMediaController, "sampleAudioEnergy"> = {
    sampleAudioEnergy: async () => {
      energy += 1;
      return [{ id: "voice", energy, duration: energy * 10 }];
    },
  };
  const renders = renderCounter();
  const view = renderHook(() => {
    renders.hit("meeting");
    // SAFETY: the guard calls only sampleAudioEnergy on the controller.
    return useIdleCallGuard(controller as MeetingMediaController, true, () => {});
  });
  await act(async () => {
    await Promise.resolve();
  });
  renders.reset();

  for (let tick = 0; tick < 12; tick++)
    await act(async () => {
      jest.advanceTimersByTime(5_000);
      await Promise.resolve();
    });
  expect(energy).toBe(13);
  expect(renders.total()).toBe(0);
  expect(view.result.current.prompt).toBeNull();
  view.unmount();
  jest.useRealTimers();
});
