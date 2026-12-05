import { seededRandom } from "../config/generate.ts";
import { BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { eyeStyleFrames, eyeStyleRuns, Violations } from "./test-support.ts";
import { expect, test } from "bun:test";

const INPUT: ControllerInput = {
  mood: "waiting",
  body: "circle",
  eyes: EYE_STYLES[0],
  world: "space",
  ambient: "lively",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};

test("an eye style changes only the eyes, so one run renders every eye style", () => {
  const violations = new Violations();
  const rendered = eyeStyleFrames();
  try {
    for (const body of BODIES) {
      for (const world of WORLDS) {
        const input: ControllerInput = { ...INPUT, body, world };
        const reference = new AvatarController(5, input, 0, seededRandom(5));
        const avatars = EYE_STYLES.map(
          (eyes) => new AvatarController(5, { ...input, eyes }, 0, seededRandom(5)),
        );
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
    const avatar = new AvatarController(5, INPUT, 0, seededRandom(5));
    expect(rendered.render(avatar.frame(0, { lastActivity: 0, look: null }))).toHaveLength(
      EYE_STYLES.length,
    );
    const held = avatar.still(4, { lastActivity: 0, look: null });
    // The first frame after a resume builds a new frame but returns the stored one.
    const resumed = avatar.frame(1000, { lastActivity: 0, look: null });
    expect(resumed).toBe(held);
    expect(() => rendered.render(resumed)).toThrow("not the one the controller just built");
  } finally {
    rendered.restore();
  }
});

test("Lumen sweeps get one seeded random path per eye style and configuration", () => {
  expect(eyeStyleRuns("circle", "a")).toEqual([{ styles: EYE_STYLES, label: "" }]);
  const runs = eyeStyleRuns("lumen", "a");
  expect(runs.map((run) => run.styles)).toEqual(EYE_STYLES.map((eyes) => [eyes]));
  const seeds = [...runs, ...eyeStyleRuns("lumen", "b")].map((run) => run.label);
  expect(new Set(seeds).size).toBe(EYE_STYLES.length * 2);
});
