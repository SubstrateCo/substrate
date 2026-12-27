import { AVAILABLE_BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { INPUT, ENV, eyeStyleFrames, frameMatrix, Violations } from "./test-support.ts";
import { expect, test } from "bun:test";

const baseInput: ControllerInput = {
  ...INPUT,
  mood: "waiting",
  eyes: EYE_STYLES[0],
  world: "space",
  ambient: "lively",
};

test("the matrix applies the emitted final translation before scaling", () => {
  const frame = new AvatarController(5, baseInput, 0).still(0, ENV);
  const transform = "translate(1 2) rotate(0) translate(0 5) scale(2 3) translate(0 -4)";
  expect(frameMatrix({ ...frame, transform })).toEqual([2, 0, 0, 3, 1, -5]);
});

test("an eye style changes only the eyes, so one run renders every eye style", () => {
  const violations = new Violations();
  const rendered = eyeStyleFrames();
  try {
    for (const body of AVAILABLE_BODIES) {
      for (const world of WORLDS) {
        const input: ControllerInput = { ...baseInput, body, world };
        const reference = new AvatarController(5, input, 0);
        const avatars = EYE_STYLES.map((eyes) => new AvatarController(5, { ...input, eyes }, 0));
        for (let now = 0; now <= 3000; now += 40) {
          const all = [reference, ...avatars];
          if (now === 400) for (const avatar of all) avatar.play("spin", now);
          if (now === 1200) for (const avatar of all) avatar.poke(0.3, -0.2, now);
          if (now === 2000)
            for (const [i, avatar] of all.entries())
              avatar.update(
                { ...input, eyes: i === 0 ? input.eyes : EYE_STYLES[i - 1]!, mood: "love" },
                now,
              );
          const env = {
            lastActivity: 0,
            look: now >= 800 && now < 1600 ? { x: 0.5, y: -0.2 } : null,
          };
          for (const [i, { eyes, frame }] of rendered.render(reference.frame(now, env)).entries()) {
            violations.check(
              Bun.deepEquals(avatars[i]!.frame(now, env), frame),
              () => `${body}/${eyes}/${world} at ${now}ms`,
            );
          }
        }
      }
    }
  } finally {
    rendered.restore();
  }
  expect(violations.list).toEqual([]);
});

test("rendering refuses the stored frame that the first frame after a resume returns", () => {
  const rendered = eyeStyleFrames();
  try {
    const avatar = new AvatarController(5, baseInput, 0);
    expect(rendered.render(avatar.frame(0, ENV))).toHaveLength(EYE_STYLES.length);
    const held = avatar.still(4, ENV);
    // The first frame after a resume builds a new frame but returns the stored one.
    const resumed = avatar.frame(1000, ENV);
    expect(resumed).toBe(held);
    expect(() => rendered.render(resumed)).toThrow("not the one the controller just built");
  } finally {
    rendered.restore();
  }
});
