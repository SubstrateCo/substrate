import { BODIES, WORLDS } from "../../config/presets.ts";
import { CHARACTERS } from "../characters/registry.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import type { Frame } from "../frame/frame.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { eyeStyleFrames, eyeStyleRuns, Violations } from "../test-support.ts";
import { expect, test } from "bun:test";

const INPUT: ControllerInput = {
  mood: "listening",
  body: "circle",
  eyes: "round",
  world: "floor",
  ambient: "off",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
const stretch = (frame: Frame) =>
  Math.hypot(frame.matrix[2], frame.matrix[3]) / Math.hypot(frame.matrix[0], frame.matrix[1]);

test("mood targets retain emotional posture without a second breathing oscillator", () => {
  for (const mood of ["waiting", "sorry", "drowsy", "asleep"] as const) {
    for (let time = 0; time < 15; time += 0.13) {
      const target = MOOD_TARGETS[mood](time, createNoise(1));
      expect(target.squashY ?? 1).toBe(mood === "sorry" ? 0.95 : 1);
      expect(target.squashX ?? 1).toBe(mood === "sorry" ? 1.04 : 1);
    }
  }
});

test("quiet awake states share a subtle breathing baseline", () => {
  for (const mood of [
    "waiting",
    "listening",
    "thinking",
    "reading",
    "focused",
    "searching",
  ] as const) {
    const avatar = new AvatarController(7, { ...INPUT, mood }, 0);
    const values: number[] = [];
    for (let now = 0; now <= 8000; now += 16) {
      const frame = avatar.frame(now, ENV);
      if (now > 1000) values.push(stretch(frame));
    }
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.015);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.08);
  }
});

test("still refreshes keep a stable breath-free emotional posture", () => {
  for (const mood of ["waiting", "listening", "sorry", "drowsy", "asleep"] as const) {
    const avatar = new AvatarController(9, { ...INPUT, mood }, 0);
    const first = avatar.still(0, ENV);
    for (const now of [17, 1200, 5100, 17313]) {
      expect(avatar.still(now, ENV).matrix).toEqual(first.matrix);
    }
  }
});

test("mood and attention changes do not restart the output breathing cycle", () => {
  const avatar = new AvatarController(7, INPUT, 0);
  const continuous = new AvatarController(7, INPUT, 0);
  const moods = ["listening", "thinking", "reading", "waiting"] as const;
  let index = 0;
  for (let now = 0; now <= 12000; now += 16) {
    if (now % 960 === 0) {
      const before = avatar.frame(now, ENV);
      avatar.play("nod", now);
      avatar.update({ ...INPUT, mood: moods[index++ % moods.length]! }, now);
      expect(avatar.frame(now, ENV).matrix).toEqual(before.matrix);
    }
    const look = { x: Math.sin(now / 1000) * 0.4, y: 0.2 };
    const frame = avatar.frame(now, { ...ENV, look });
    const reference = continuous.frame(now, ENV);
    if (now > 1000) expect(Math.abs(stretch(frame) - stretch(reference))).toBeLessThan(0.018);
  }
});

test("sleep strength blends smoothly and settles to a deeper breath without replacing the clock", () => {
  const sleepy = new AvatarController(7, INPUT, 0);
  const awake = new AvatarController(7, INPUT, 0);
  const deep: number[] = [];
  const quiet: number[] = [];
  let previous = 1;
  for (let now = 0; now <= 16000; now += 16) {
    if (now === 3200 || now === 5120) {
      const before = sleepy.frame(now, ENV);
      sleepy.play("nod", now);
      sleepy.update({ ...INPUT, mood: now === 3200 ? "drowsy" : "asleep" }, now);
      expect(sleepy.frame(now, ENV).matrix).toEqual(before.matrix);
    }
    const frame = sleepy.frame(now, ENV);
    const reference = awake.frame(now, ENV);
    const value = stretch(frame);
    expect(Math.abs(value - previous)).toBeLessThan(0.035);
    previous = value;
    if (now > 8000) {
      deep.push(value);
      quiet.push(stretch(reference));
    }
  }
  const deepRange = Math.max(...deep) - Math.min(...deep);
  const quietRange = Math.max(...quiet) - Math.min(...quiet);
  // Frame matrices round to hundredths, so compare visible depth rather than an exact ratio.
  expect(deepRange).toBeGreaterThan(quietRange + 0.015);
  expect(deepRange).toBeLessThan(quietRange * 3.3);
});

test("a gesture keeps its motion while the independent breathing cycle continues underneath", () => {
  const avatar = new AvatarController(7, INPUT, 0);
  const quiet = new AvatarController(7, INPUT, 0);
  let jump = 0;
  const height = (frame: Frame) =>
    Number(/translate\([-\d.]+ ([-\d.]+)/.exec(frame.transform)?.[1]);
  for (let now = 0; now <= 6000; now += 16) {
    if (now === 960) avatar.play("jump", now);
    const frame = avatar.frame(now, ENV);
    const reference = quiet.frame(now, ENV);
    if (now > 960 && now < 1960) jump = Math.max(jump, height(reference) - height(frame));
    if (now > 2000) expect(frame.matrix).toEqual(reference.matrix);
  }
  expect(jump).toBeGreaterThan(12);
});

test("irregular frame gaps resume the current breathing phase instead of accumulating frame time", () => {
  const regular = new AvatarController(7, INPUT, 0);
  const paused = new AvatarController(7, INPUT, 0);
  let previous = 1;
  for (let now = 0; now <= 12000; now += 16) {
    const reference = regular.frame(now, ENV);
    if (now > 960 && now < 10000) continue;
    const frame = paused.frame(now, ENV);
    const value = stretch(frame);
    expect(Math.abs(value - previous)).toBeLessThan(0.035);
    previous = value;
    if (now >= 11200) expect(Math.abs(value - stretch(reference))).toBeLessThan(0.012);
  }
});

// One test per body keeps each test well inside the timeout.
test.each(BODIES)(
  "every eye style and world of %s breathes without changing its body path",
  (body) => {
    const violations = new Violations();
    const rendered = eyeStyleFrames();
    try {
      for (const world of WORLDS) {
        for (const run of eyeStyleRuns(body, `breathing:${world}`)) {
          // A run renders its eye styles; breathing and the body path do not depend on them.
          const named = run.styles.length > 1 ? "every eye style" : run.styles[0];
          const input: ControllerInput = { ...INPUT, body, eyes: run.styles[0]!, world };
          const avatar = new AvatarController(7, input, 0, run.lumenRandom);
          const values: number[] = [];
          for (let now = 0; now <= 8000; now += 16) {
            const frame = avatar.frame(now, ENV);
            if (now % 160 !== 0) continue;
            const styles = rendered.render(frame, run.styles);
            const at = `${body}/${named}/${world}${run.label} at ${now}ms`;
            const still = new AvatarController(7, input, 0).still(now, ENV).body;
            // A body with its own outline moves it with its flex; its breath is still a transform.
            violations.check(
              CHARACTERS[body].outline !== undefined || frame.body === still,
              () => `${at}: body ${frame.body} != ${still}`,
            );
            violations.check(frame.matrix.every(Number.isFinite), () => `${at}: matrix`);
            violations.check(
              !/NaN|Infinity/.test(frame.transform),
              () => `${at}: transform ${frame.transform}`,
            );
            for (const { eyes, frame: styled } of styles) {
              for (const eye of styled.eyes) {
                const where = `${body}/${eyes}/${world}${run.label} at ${now}ms`;
                violations.check(!/NaN|Infinity/.test(eye.d), () => `${where}: eye ${eye.d}`);
                violations.check(
                  [eye.glint.x, eye.glint.y, eye.strokeWidth, eye.opacity].every(Number.isFinite),
                  () => `${where}: eye values`,
                );
              }
            }
            if (now > 1000) values.push(stretch(frame));
          }
          const range = Math.max(...values) - Math.min(...values);
          violations.check(
            range > 0.015 && range < 0.08,
            () => `${body}/${named}/${world}${run.label}: breathing range ${range}`,
          );
        }
      }
    } finally {
      rendered.restore();
    }
    expect(violations.list).toEqual([]);
  },
);
