import type { MeetingMediaController } from "../media/controller";
import { renderCounter } from "@/components/test-support";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, jest, test } from "bun:test";

const { useIdleCallGuard } = await import("./idle-call");

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

test("ten minutes of talking and the idle window render nothing until the prompt appears once", async () => {
  jest.useFakeTimers();
  let energy = 0;
  let duration = 0;
  let audible = true;
  const controller: Pick<MeetingMediaController, "sampleAudioEnergy"> = {
    sampleAudioEnergy: async () => {
      if (audible) energy += 1;
      duration += 5;
      return [{ id: "voice", energy, duration }];
    },
  };
  const renders = renderCounter();
  const view = renderHook(() => {
    renders.hit("meeting");
    return useIdleCallGuard(controller, true, () => {});
  });
  await act(async () => {
    await Promise.resolve();
  });
  renders.reset();

  const advanceSample = async () =>
    await act(async () => {
      jest.advanceTimersByTime(5_000);
      await Promise.resolve();
    });
  for (let tick = 0; tick < 120; tick++) await advanceSample();
  expect(energy).toBe(121);
  expect(renders.total()).toBe(0);
  expect(view.result.current.prompt).toBeNull();

  audible = false;
  for (let tick = 0; tick < 119; tick++) await advanceSample();
  expect(renders.total()).toBe(0);
  expect(view.result.current.prompt).toBeNull();

  await advanceSample();
  expect(renders.total()).toBe(1);
  const deadline = Date.now() + 60_000;
  expect(view.result.current.prompt).toEqual({ deadline });

  await advanceSample();
  expect(renders.total()).toBe(1);
  expect(view.result.current.prompt).toEqual({ deadline });
});
