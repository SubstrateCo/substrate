import { AvatarController } from "./controller.ts";
import { Spring } from "./spring.ts";
import { ENV, INPUT } from "./test-support.ts";
import { expect, spyOn, test } from "bun:test";

test("waiting avatars breathe and look around with at most eight spring steps per frame on average", () => {
  const avatar = new AvatarController(7, { ...INPUT, mood: "waiting", ambient: "subtle" }, 0);
  const initial = avatar.still(0, ENV);
  const step = spyOn(Spring.prototype, "step");
  try {
    let frame = initial;
    for (let i = 1; i <= 90; i++) frame = avatar.frame((i * 1000) / 30, ENV);
    expect(frame.transform).not.toEqual(initial.transform);
    expect(frame.eyes[0].d).not.toEqual(initial.eyes[0].d);
    expect(step.mock.calls.length).toBeLessThanOrEqual(90 * 8);
  } finally {
    step.mockRestore();
  }
});
