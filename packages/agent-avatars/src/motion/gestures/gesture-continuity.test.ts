import { BODIES, WORLDS } from "../../config/presets.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import type { Frame } from "../frame/frame.ts";
import { eyeStyleFrames, eyeStyleRuns, Violations } from "../test-support.ts";
import { MOTIONS } from "./gestures.ts";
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
const height = (frame: Frame) => Number(/translate\([-\d.]+ ([-\d.]+)/.exec(frame.transform)?.[1]);
const scales = (frame: Frame) =>
  /scale\(([-\d.]+) ([-\d.]+)/.exec(frame.transform)!.slice(1).map(Number);

test("a fresh jump keeps its authored crouch before lift, without a 400ms fade", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  const quiet = new AvatarController(1, INPUT, 0);
  avatar.frame(0, ENV);
  quiet.frame(0, ENV);
  avatar.play("jump", 0);
  for (let now = 4; now <= 440; now += 4) {
    const frame = avatar.frame(now, ENV);
    const baseline = quiet.frame(now, ENV);
    if (now === 64 || now === 120 || now === 160) {
      const expected = MOTIONS.jump.delta(now / 1000, { x: 0, y: 0 });
      expect(Math.abs(scales(frame)[1]! - scales(baseline)[1]! - expected.squashY!)).toBeLessThan(
        0.015,
      );
      expect(scales(frame)[1]! - scales(baseline)[1]!).toBeLessThan(-0.08);
      expect(height(frame)).toBe(height(baseline));
    }
    if (now === 440) expect(height(baseline) - height(frame)).toBeGreaterThan(15);
  }
});

test("the state-entry settle keeps its early authored dip", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  const quiet = new AvatarController(1, INPUT, 0);
  avatar.frame(0, ENV);
  quiet.frame(0, ENV);
  avatar.update({ ...INPUT, mood: "thinking" }, 0);
  const dip = avatar.frame(100, ENV);
  const baseline = quiet.frame(100, ENV);
  expect(scales(dip)[1]! - scales(baseline)[1]!).toBeLessThan(-0.05);
});

test("fresh nonzero poke and bounce entries are continuous but reach their authored motion promptly", () => {
  for (const motion of ["poke", "bounce"] as const) {
    const avatar = new AvatarController(1, INPUT, 0);
    const quiet = new AvatarController(1, INPUT, 0);
    const before = avatar.frame(0, ENV);
    quiet.frame(0, ENV);
    avatar.play(motion, 0);
    expect(avatar.frame(0, ENV).matrix).toEqual(before.matrix);
    for (let now = 4; now <= 100; now += 4) {
      const frame = avatar.frame(now, ENV);
      const baseline = quiet.frame(now, ENV);
      if (now === 100) {
        const spec = MOTIONS[motion];
        const delta = spec.delta(0.1 / spec.duration, { x: 0, y: 0 });
        expect(
          Math.abs(scales(frame)[1]! - scales(baseline)[1]! - (delta.squashY ?? 0)),
        ).toBeLessThan(0.012);
        expect(Math.abs(height(baseline) - height(frame) - (delta.hop ?? 0))).toBeLessThan(0.012);
      }
    }
  }
});

test("replacing an ascending jump preserves displayed position and near-boundary velocity", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  avatar.frame(0, ENV);
  avatar.play("jump", 0);
  for (let now = 4; now < 316; now += 4) avatar.frame(now, ENV);
  const previous = avatar.frame(316, ENV);
  const before = avatar.frame(320, ENV);
  const velocity = (height(before) - height(previous)) / 0.004;
  expect(Math.abs(velocity)).toBeGreaterThan(30);
  avatar.play("nod", 320);
  const replaced = avatar.frame(320, ENV);
  expect(replaced.matrix).toEqual(before.matrix);
  expect(replaced.eyes).toEqual(before.eyes);
  const next = avatar.frame(324, ENV);
  const incomingVelocity = (height(next) - height(replaced)) / 0.004;
  expect(Math.abs(incomingVelocity - velocity)).toBeLessThan(12);
});

test("three between-frame replacements follow the last displayed motion rather than resetting velocity", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  avatar.frame(0, ENV);
  avatar.play("jump", 0);
  for (let now = 4; now < 316; now += 4) avatar.frame(now, ENV);
  const previous = avatar.frame(316, ENV);
  const before = avatar.frame(320, ENV);
  const velocity = (height(before) - height(previous)) / 0.004;
  avatar.play("nod", 323);
  avatar.play("peek", 325);
  avatar.play("wink", 327);
  let current = avatar.frame(328, ENV);
  expect(Math.abs((height(current) - height(before)) / 0.008 - velocity)).toBeLessThan(12);
  let replacementAt = 332;
  for (const motion of ["nod", "peek", "wink"] as const) {
    const now = replacementAt;
    replacementAt += 32;
    const boundary = avatar.frame(now, ENV);
    avatar.play(motion, now);
    expect(avatar.frame(now, ENV).matrix).toEqual(boundary.matrix);
    current = avatar.frame(now + 4, ENV);
    expect(Math.abs(height(current) - height(boundary))).toBeLessThan(0.5);
  }
  const quiet = new AvatarController(1, INPUT, 0);
  for (let now = 416; now <= 2000; now += 16) {
    current = avatar.frame(now, ENV);
    quiet.frame(now, ENV);
  }
  expect(current.matrix).toEqual(quiet.frame(2000, ENV).matrix);
});

test("a fresh wink closes on its authored timeline and an interruption preserves eye openness", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  avatar.frame(0, ENV);
  avatar.play("wink", 0);
  for (let now = 4; now <= 272; now += 4) avatar.frame(now, ENV);
  const shut = avatar.frame(272, ENV);
  expect(shut.eyes[1].glint.r).toBeLessThan(0.2);
  expect(shut.eyes[0].glint.r).toBeGreaterThan(0.4);
  avatar.play("nod", 272);
  expect(avatar.frame(272, ENV).eyes).toEqual(shut.eyes);
  const reopened: number[] = [];
  for (let now = 276; now <= 800; now += 4) {
    const eye = avatar.frame(now, ENV).eyes[1];
    expect(Number.isFinite(eye.glint.r)).toBe(true);
    reopened.push(eye.glint.r);
  }
  expect(Math.max(...reopened)).toBeGreaterThan(0.4);
});

test("replacing a closing wink carries its closing direction instead of pausing or reopening", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  avatar.frame(0, ENV);
  avatar.play("wink", 0);
  for (let now = 4; now <= 128; now += 4) avatar.frame(now, ENV);
  const before = avatar.frame(130, ENV);
  avatar.play("peek", 130);
  expect(avatar.frame(130, ENV).eyes).toEqual(before.eyes);
  const next = avatar.frame(134, ENV);
  expect(next.eyes[1].glint.r).toBeLessThan(before.eyes[1].glint.r);
  expect(next.eyes[0].glint.r).toBeGreaterThan(0.4);
});

test("near-complete turns use the short angular residual rather than unwinding a full revolution", () => {
  for (const motion of ["spin", "flip"] as const) {
    const avatar = new AvatarController(1, INPUT, 0);
    avatar.frame(0, ENV);
    avatar.play(motion, 0);
    for (let now = 4; now <= 1040; now += 4) avatar.frame(now, ENV);
    const before = avatar.frame(1040, ENV);
    avatar.play("wink", 1040);
    expect(avatar.frame(1040, ENV).eyes).toEqual(before.eyes);
    for (let now = 1044; now <= 1600; now += 4) {
      expect(Math.min(...avatar.frame(now, ENV).eyes.map((eye) => eye.opacity))).toBeGreaterThan(
        0.8,
      );
    }
  }
});

test("a long frame gap discards stale velocity and converges without a large launch", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  avatar.frame(0, ENV);
  avatar.play("jump", 0);
  for (let now = 4; now <= 320; now += 4) avatar.frame(now, ENV);
  const before = avatar.frame(320, ENV);
  avatar.play("wink", 10000);
  let current = avatar.frame(10000, ENV);
  expect(Math.abs(height(current) - height(before))).toBeLessThan(0.02);
  const quiet = new AvatarController(1, INPUT, 0);
  quiet.frame(10000, ENV);
  for (let now = 10016; now <= 11600; now += 16) {
    const next = avatar.frame(now, ENV);
    expect(Math.abs(height(next) - height(current))).toBeLessThan(2);
    current = next;
    quiet.frame(now, ENV);
  }
  expect(Math.abs(height(current) - height(quiet.frame(11600, ENV)))).toBeLessThan(0.02);
});

test("replacement residuals stay finite for all body, eye-style and world combinations", () => {
  const violations = new Violations();
  const rendered = eyeStyleFrames();
  try {
    for (const body of BODIES) {
      for (const world of WORLDS) {
        for (const run of eyeStyleRuns(body, `residuals:${world}`)) {
          // A run renders its eye styles; gestures do not depend on them.
          const named = run.styles.length > 1 ? "every eye style" : run.styles[0];
          const avatar = new AvatarController(
            1,
            { ...INPUT, body, eyes: run.styles[0]!, world },
            0,
            run.lumenRandom,
          );
          avatar.frame(0, ENV);
          avatar.play("jump", 0);
          for (let now = 8; now <= 2000; now += 8) {
            if (now === 320) avatar.play("wink", 317);
            if (now === 352) avatar.play("peek", 349);
            if (now === 384) avatar.play("nod", 381);
            const frame = avatar.frame(now, ENV);
            if (now % 80 !== 0) continue;
            const at = `${body}/${named}/${world}${run.label} at ${now}ms`;
            violations.check(frame.matrix.every(Number.isFinite), () => `${at}: matrix`);
            violations.check(
              !/NaN|Infinity/.test(frame.transform),
              () => `${at}: transform ${frame.transform}`,
            );
            violations.check(!/NaN|Infinity/.test(frame.body), () => `${at}: body ${frame.body}`);
            for (const { eyes, frame: styled } of rendered.render(frame, run.styles)) {
              for (const eye of styled.eyes) {
                const where = `${body}/${eyes}/${world}${run.label} at ${now}ms`;
                violations.check(!/NaN|Infinity/.test(eye.d), () => `${where}: eye ${eye.d}`);
                violations.check(
                  [eye.opacity, eye.strokeWidth, eye.glint.r].every(Number.isFinite),
                  () => `${where}: eye values`,
                );
              }
            }
          }
        }
      }
    }
  } finally {
    rendered.restore();
  }
  expect(violations.list).toEqual([]);
});

test("interruptions around piecewise boundaries cannot turn scale discontinuities into large residuals", () => {
  for (const step of [4, 8, 16, 33]) {
    for (const [motion, boundary] of [
      ["jump", 180],
      ["jump", 700],
      ["jump", 850],
      ["bounce", 500],
      ["bounce", 880],
      ["bounce", 1150],
      ["spinBounce", 700],
      ["spinBounce", 1600],
      ["spinDizzy", 950],
    ] as const) {
      for (const offset of [-step, -1, 0, 1, step]) {
        const at = boundary + offset;
        const avatar = new AvatarController(1, INPUT, 0);
        avatar.frame(0, ENV);
        avatar.play(motion, 0);
        for (let now = step; now < at; now += step) avatar.frame(now, ENV);
        const before = avatar.frame(at, ENV);
        avatar.play("nod", at);
        expect(avatar.frame(at, ENV).matrix).toEqual(before.matrix);
        for (let now = at + step; now <= at + 800; now += step) {
          const frame = avatar.frame(now, ENV);
          for (const scale of scales(frame)) {
            expect(scale, `${motion} at ${at} step ${step} sample ${now}`).toBeGreaterThan(0.65);
            expect(scale, `${motion} at ${at} step ${step} sample ${now}`).toBeLessThan(1.5);
          }
          expect(Math.abs(height(frame) - height(before))).toBeLessThan(25);
          const x = (value: Frame) => Number(/translate\(([-\d.]+)/.exec(value.transform)?.[1]);
          expect(Math.abs(x(frame) - x(before))).toBeLessThan(15);
        }
      }
    }
  }
});

test("authored jump joins preserve scale position through launch, landing and release", () => {
  for (const at of [0.18, 0.7, 0.85]) {
    const before = MOTIONS.jump.delta(at - 1e-7, { x: 0, y: 0 });
    const after = MOTIONS.jump.delta(at + 1e-7, { x: 0, y: 0 });
    for (const key of ["squashX", "squashY", "hop"] as const) {
      expect(Math.abs((after[key] ?? 0) - (before[key] ?? 0))).toBeLessThan(0.001);
    }
  }
});

test("uninterrupted piecewise gestures have bounded scale and position changes at every sampling cadence", () => {
  for (const step of [4, 8, 16, 33]) {
    for (const [motion, boundaries] of [
      ["jump", [180, 700, 850]],
      ["bounce", [500, 880, 1150]],
      ["spinBounce", [700, 1600]],
      ["spinDizzy", [950]],
    ] as const) {
      const avatar = new AvatarController(1, INPUT, 0);
      let previous = avatar.frame(0, ENV);
      avatar.play(motion, 0);
      const times = new Set<number>();
      const end = MOTIONS[motion].duration * 1000 + 80;
      for (let now = step; now <= end; now += step) times.add(now);
      for (const at of boundaries) {
        times.add(at - 1);
        times.add(at);
        times.add(at + 1);
      }
      for (const now of [...times].sort((a, b) => a - b)) {
        const frame = avatar.frame(now, ENV);
        const currentScales = scales(frame);
        const previousScales = scales(previous);
        for (const [i, scale] of currentScales.entries()) {
          expect(scale).toBeGreaterThan(0.65);
          expect(scale).toBeLessThan(1.5);
          expect(Math.abs(scale - previousScales[i]!)).toBeLessThan(0.16);
        }
        expect(Math.abs(height(frame) - height(previous))).toBeLessThan(6);
        const x = (value: Frame) => Number(/translate\(([-\d.]+)/.exec(value.transform)?.[1]);
        expect(Math.abs(x(frame) - x(previous))).toBeLessThan(5);
        previous = frame;
      }
    }
  }
});
