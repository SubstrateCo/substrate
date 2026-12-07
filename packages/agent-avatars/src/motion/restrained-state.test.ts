import { BODIES, WORLDS } from "../config/presets.ts";
import { CHARACTERS } from "./characters/registry.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import type { Frame } from "./frame/frame.ts";
import { MOOD_TARGETS } from "./moods.ts";
import { createNoise } from "./noise.ts";
import { eyeStyleFrames, eyeStyleRuns, Violations } from "./test-support.ts";
import { expect, test } from "bun:test";

const INPUT: ControllerInput = {
  mood: "waiting",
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
const height = (frame: Frame) => Number(/translate\([-\d.]+ ([-\d.]+)/.exec(frame.transform)?.[1]);

test("subtle/off happy and love entries never turn away after their eye-kind swap", () => {
  for (const ambient of ["subtle", "off"] as const) {
    for (const mood of ["happy", "love"] as const) {
      const avatar = new AvatarController(3, { ...INPUT, ambient }, 0);
      avatar.frame(0, ENV);
      avatar.update({ ...INPUT, ambient, mood }, 100);
      for (let now = 100; now <= 1800; now += 16) {
        const frame = avatar.frame(now, ENV);
        if (now > 400)
          expect(Math.min(...frame.eyes.map((eye) => eye.opacity))).toBeGreaterThan(0.8);
      }
    }
  }
});

test("quiet happy/love have a bounded onset, then hold their emotional eyes and blush", () => {
  for (const ambient of ["subtle", "off"] as const) {
    for (const mood of ["happy", "love"] as const) {
      let response = 0;
      for (let t = 0; t < 1; t += 0.02) {
        const target = MOOD_TARGETS[mood](t, createNoise(3), ambient);
        response = Math.max(response, target.hop ?? 0);
        expect(target.hop ?? 0).toBeLessThanOrEqual(2.1);
      }
      expect(response).toBeGreaterThan(0.5);
      for (let t = 2; t <= 12; t += 0.1) {
        const target = MOOD_TARGETS[mood](t, createNoise(3), ambient);
        expect(target.hop ?? 0).toBe(0);
        expect(Math.abs(target.roll ?? 0)).toBeLessThan(0.003);
        expect(target.eyeKind).toBe(mood === "happy" ? "happy" : "heart");
        expect(target.blush).toBeGreaterThanOrEqual(0.7);
      }
    }
  }
});

test("quiet working holds task focus with sparse small shifts instead of orbiting or hopping", () => {
  for (const ambient of ["subtle", "off"] as const) {
    const gazes = new Set<number>();
    let previous = MOOD_TARGETS.working(0, createNoise(3), ambient);
    for (let t = 0; t <= 12; t += 0.1) {
      const target = MOOD_TARGETS.working(t, createNoise(3), ambient);
      gazes.add(target.gazeX!);
      expect(target.hop ?? 0).toBe(0);
      expect(Math.abs(target.gazeX! - previous.gazeX!)).toBeLessThan(0.25);
      expect(Math.abs(target.gazeY! - 0.25)).toBeLessThanOrEqual(0.06);
      expect(target.blinks).not.toBe(false);
      previous = target;
    }
    expect(gazes.size).toBeGreaterThan(1);
    expect(gazes.size).toBeLessThanOrEqual(5);
  }
});

test("working visibly blinks at every ambient setting", () => {
  for (const ambient of ["subtle", "off", "lively"] as const) {
    const avatar = new AvatarController(3, { ...INPUT, ambient, mood: "working" }, 0);
    let blink = false;
    let open = false;
    for (let now = 0; now <= 16000; now += 16) {
      const eye = avatar.frame(now, ENV).eyes[0];
      if (eye.opacity > 0.8 && now > 1000) {
        if (eye.glint.opacity === 0) blink = true;
        if (eye.glint.opacity > 0.8) open = true;
      }
    }
    expect(blink).toBe(true);
    expect(open).toBe(true);
  }
});

test("off omits optional listening nods while subtle keeps sparse acknowledgements", () => {
  const ranges: number[] = [];
  for (const ambient of ["off", "subtle"] as const) {
    const avatar = new AvatarController(3, { ...INPUT, mood: "listening", ambient }, 0);
    const ys: number[] = [];
    for (let now = 0; now <= 20000; now += 16) {
      const frame = avatar.frame(now, ENV);
      if (now > 1000) ys.push(frame.eyes[0].glint.y);
    }
    ranges.push(Math.max(...ys) - Math.min(...ys));
  }
  expect(ranges[0]).toBeLessThan(2);
  expect(ranges[1]).toBeGreaterThan(3);
});

test("explicit spins, flips and jumps still work at all ambient settings", () => {
  for (const ambient of ["subtle", "off", "lively"] as const) {
    for (const motion of ["spin", "flip", "jump"] as const) {
      const avatar = new AvatarController(3, { ...INPUT, mood: "listening", ambient }, 0);
      const initial = avatar.frame(0, ENV);
      avatar.play(motion, 0);
      let minimum = 1;
      let jump = 0;
      let final = initial;
      for (let now = 16; now <= 1100; now += 16) {
        const frame = avatar.frame(now, ENV);
        minimum = Math.min(minimum, Math.max(...frame.eyes.map((eye) => eye.opacity)));
        jump = Math.max(jump, height(initial) - height(frame));
        final = frame;
      }
      if (motion === "jump") expect(jump).toBeGreaterThan(12);
      else {
        expect(minimum).toBeLessThan(0.2);
        expect(Math.min(...final.eyes.map((eye) => eye.opacity))).toBeGreaterThan(0.8);
      }
    }
  }
});

test("lively happy retains its sustained expressive motion", () => {
  const hops = Array.from(
    { length: 200 },
    (_, i) => MOOD_TARGETS.happy(2 + i * 0.02, createNoise(3), "lively").hop ?? 0,
  );
  expect(Math.max(...hops)).toBeGreaterThan(5);
  expect(Math.min(...hops)).toBe(0);
});

test("lively love and working retain their existing expressive target motion", () => {
  const loveHops: number[] = [];
  const loveEyes: number[] = [];
  const workingX: number[] = [];
  const workingY: number[] = [];
  const workingHops: number[] = [];
  for (let t = 2; t < 6; t += 0.02) {
    const love = MOOD_TARGETS.love(t, createNoise(3), "lively");
    const working = MOOD_TARGETS.working(t, createNoise(3), "lively");
    loveHops.push(love.hop!);
    loveEyes.push(love.eyeScale!);
    workingX.push(working.gazeX!);
    workingY.push(working.gazeY!);
    workingHops.push(working.hop!);
  }
  expect(Math.max(...loveHops) - Math.min(...loveHops)).toBeGreaterThan(2.5);
  expect(Math.max(...loveEyes) - Math.min(...loveEyes)).toBeGreaterThan(0.18);
  expect(Math.max(...workingX) - Math.min(...workingX)).toBeGreaterThan(1);
  expect(Math.max(...workingY) - Math.min(...workingY)).toBeGreaterThan(0.8);
  expect(Math.max(...workingHops)).toBeGreaterThan(1);
});

// One test per body, world, ambient level and mood keeps each test well inside the timeout.
for (const body of BODIES)
  for (const world of WORLDS)
    for (const ambient of ["subtle", "off"] as const)
      for (const mood of ["happy", "love", "working"] as const)
        test(`restrained ${mood} stays visible, settles and remains finite for every eye style of ${body}/${world}/${ambient}`, () => {
          const violations = new Violations();
          const rendered = eyeStyleFrames();
          try {
            for (const run of eyeStyleRuns(body, `restrained:${world}:${ambient}:${mood}`)) {
              // A run renders its eye styles; motion and the body path do not depend on them.
              const named = run.styles.length > 1 ? "every eye style" : run.styles[0];
              const input: ControllerInput = {
                ...INPUT,
                body,
                eyes: run.styles[0]!,
                world,
                ambient,
              };
              const avatar = new AvatarController(3, input, 0, run.lumenRandom);
              avatar.frame(0, ENV);
              avatar.update({ ...input, mood }, 0);
              const heights: number[] = [];
              for (let now = 16; now <= 3040; now += 16) {
                const frame = avatar.frame(now, ENV);
                if (now > 2000 && world === "floor") heights.push(height(frame));
                if (now % 160 !== 0) continue;
                const styles = rendered.render(frame, run.styles);
                const at = `${world}/${ambient}/${mood}/${named}${run.label} at ${now}ms`;
                const still = new AvatarController(3, input, 0).still(now, ENV).body;
                // A body with its own outline moves it with its clock and its flex.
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
                  const where = `${world}/${ambient}/${mood}/${eyes}${run.label} at ${now}ms`;
                  for (const eye of styled.eyes) {
                    violations.check(!/NaN|Infinity/.test(eye.d), () => `${where}: eye ${eye.d}`);
                    violations.check(
                      [eye.glint.x, eye.glint.y, eye.strokeWidth, eye.opacity].every(
                        Number.isFinite,
                      ),
                      () => `${where}: eye values`,
                    );
                    if (now > 320) {
                      violations.check(eye.opacity > 0.8, () => `${where}: opacity ${eye.opacity}`);
                    }
                  }
                }
              }
              if (world === "floor") {
                const range = Math.max(...heights) - Math.min(...heights);
                violations.check(
                  range < 0.05,
                  () => `${world}/${ambient}/${mood}/${named}${run.label}: height range ${range}`,
                );
              }
            }
          } finally {
            rendered.restore();
          }
          expect(violations.list).toEqual([]);
        });
