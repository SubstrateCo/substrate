import * as eyes from "../geometry/eyes.ts";
import * as paths from "../geometry/path.ts";
import { AvatarController } from "./controller.ts";
import * as frames from "./frame/frame.ts";
import type { Frame } from "./frame/frame.ts";
import { Spring } from "./spring.ts";
import { ENV, INPUT, eyeBounds, frameMatrix } from "./test-support.ts";
import { expect, spyOn, test } from "bun:test";

function landmarks(frame: Frame) {
  const [a, b, c, d, tx, ty] = frameMatrix(frame);
  const project = (x: number, y: number) => ({ x: a * x + c * y + tx, y: b * x + d * y + ty });
  return [
    project(-33, -33),
    project(33, -33),
    project(-33, 33),
    project(33, 33),
    ...frame.eyes.map((eye) => {
      const { cx, cy } = eyeBounds(eye);
      return project(cx, cy);
    }),
  ];
}

test("small waiting faces share slow paints while tracking gaze, breathing and blinks", () => {
  const paints = new Set<number>();
  let maxError = 0;
  let writes = 0;
  let blinks = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const input = { ...INPUT, mood: "waiting", ambient: "subtle" } as const;
    const reference = new AvatarController(seed, input, 0);
    const small = new AvatarController(seed, input, 0);
    reference.still(0, ENV);
    let previous = small.still(0, ENV);
    for (let i = 1; i <= 300; i++) {
      const time = (i * 1000) / 30;
      const expected = reference.frame(time, ENV);
      const actual = small.frame(time, ENV, 34);
      if (
        actual.transform !== previous.transform ||
        actual.eyes.some((eye, j) => eye.d !== previous.eyes[j]!.d)
      ) {
        writes++;
        paints.add(i);
      }
      previous = actual;
      if (eyeBounds(expected.eyes[0]).height < 3) {
        blinks++;
        expect(actual.eyes).toEqual(expected.eyes);
      }
      const targets = landmarks(expected);
      for (const [index, point] of landmarks(actual).entries()) {
        const target = targets[index]!;
        maxError = Math.max(maxError, Math.hypot(point.x - target.x, point.y - target.y));
      }
    }
  }
  expect(blinks).toBeGreaterThan(0);
  expect((maxError * 34) / 100).toBeLessThan(0.12);
  expect(writes).toBeLessThanOrEqual(720);
  expect(paints.size).toBeLessThanOrEqual(225);
});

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

test("disturbed springs settle to rest after a poke and stop stepping", () => {
  const avatar = new AvatarController(1, { ...INPUT, mood: "listening", ambient: "off" }, 0);
  const initial = avatar.frame(0, ENV);
  const initialMatrix = frameMatrix(initial);
  avatar.poke(0.5, 0, 0);

  let peakShift = 0;
  for (let i = 1; i <= 150; i++) {
    const matrix = frameMatrix(avatar.frame((i * 1000) / 30, ENV));
    const shift = Math.max(...matrix.map((value, j) => Math.abs(value - initialMatrix[j]!)));
    peakShift = Math.max(peakShift, shift);
  }
  expect(peakShift).toBeGreaterThan(2);

  const transforms = new Set<string>();
  const step = spyOn(Spring.prototype, "step");
  try {
    for (let i = 151; i <= 300; i++) {
      transforms.add(avatar.frame((i * 1000) / 30, ENV).transform);
    }
    expect(transforms.size).toBeGreaterThan(10);
    // Only the continuously moving listening/breathing springs keep stepping; poke-disturbed channels settled.
    expect(step.mock.calls.length).toBeLessThanOrEqual(150 * 4);
  } finally {
    step.mockRestore();
  }
});

test("flower stops regenerating outlines once its tempo settles in asleep", () => {
  const input = { ...INPUT, body: "flower", mood: "happy", ambient: "lively" } as const;
  const avatar = new AvatarController(1, input, 0);
  avatar.frame(0, ENV);
  avatar.frame(1000 / 30, ENV);
  avatar.update({ ...input, mood: "asleep" }, 1000 / 30);

  const earlyBodies = new Set<string>();
  let settledFrame = avatar.frame(1000 / 30, ENV);
  for (let i = 1; i <= 150; i++) {
    settledFrame = avatar.frame(((i + 1) * 1000) / 30, ENV);
    earlyBodies.add(settledFrame.body);
  }
  expect(earlyBodies.size).toBeGreaterThan(5);

  const draw = spyOn(paths, "radialPath");
  try {
    const transforms = new Set<string>();
    for (let i = 151; i <= 300; i++) {
      const frame = avatar.frame(((i + 1) * 1000) / 30, ENV);
      expect(frame.body).toBe(settledFrame.body);
      transforms.add(frame.transform);
    }
    expect(transforms.size).toBeGreaterThan(10);
    expect(draw.mock.calls.length).toBe(0);
  } finally {
    draw.mockRestore();
  }
});

test("30 Hz spring step settles at equilibrium without a floating-point ghost substep", () => {
  const spring = new Spring(0, { stiffness: 200, damping: 20 });
  const min = spyOn(Math, "min");
  try {
    spring.step(1, 1 / 30);
    expect(min.mock.calls.length).toBe(4);
  } finally {
    min.mockRestore();
  }

  for (let i = 0; i < 150; i++) spring.advance(1, 1 / 30);
  expect(spring.value).toBe(1);
  expect(spring.velocity).toBe(0);

  const step = spyOn(Spring.prototype, "step");
  try {
    expect(spring.advance(1, 1 / 30)).toBe(1);
    expect(step.mock.calls.length).toBe(0);
  } finally {
    step.mockRestore();
  }
});

test("steady breathing reuses cached eye paths in asleep and quiet working", () => {
  const asleep = new AvatarController(1, { ...INPUT, mood: "asleep", ambient: "off" }, 0);
  const settledAsleep = asleep.still(0, ENV);
  const arc = spyOn(eyes, "arcEyePath");
  try {
    const transforms = new Set<string>();
    for (let i = 1; i <= 300; i++) {
      const frame = asleep.frame((i * 1000) / 30, ENV);
      expect(frame.eyes).toEqual(settledAsleep.eyes);
      transforms.add(frame.transform);
    }
    expect(transforms.size).toBeGreaterThan(10);
    expect(arc.mock.calls.length).toBe(0);
  } finally {
    arc.mockRestore();
  }

  const working = new AvatarController(1, { ...INPUT, mood: "working", ambient: "off" }, 0);
  working.still(0, ENV);
  const open = spyOn(eyes, "openEyePath");
  try {
    const transforms = new Set<string>();
    const eyePaths = new Set<string>();
    for (let i = 1; i <= 300; i++) {
      const frame = working.frame((i * 1000) / 30, ENV);
      transforms.add(frame.transform);
      eyePaths.add(frame.eyes[0].d);
    }
    expect(transforms.size).toBeGreaterThan(10);
    expect(eyePaths.size).toBeGreaterThan(5);
    // Uncached working redraws both eyes every frame (600 calls); caching skips steady holds.
    expect(open.mock.calls.length).toBeLessThanOrEqual(300);
  } finally {
    open.mockRestore();
  }
});

test("resuming from pause returns the frozen frame without rebuilding a discarded frame", () => {
  const avatar = new AvatarController(1, { ...INPUT, body: "blob", mood: "listening" }, 0);
  const control = new AvatarController(1, { ...INPUT, body: "blob", mood: "listening" }, 0);
  for (let now = 0; now <= 320; now += 16) {
    avatar.frame(now, ENV);
    control.frame(now, ENV);
  }
  const frozen = avatar.still(324, ENV);
  const build = spyOn(frames, "buildFrame");
  const draw = spyOn(paths, "radialPath");
  try {
    const resumed = avatar.frame(10_000, ENV);
    expect(resumed).toBe(frozen);
    expect(build.mock.calls.length).toBe(0);
    expect(draw.mock.calls.length).toBe(0);

    const next = avatar.frame(10_016, ENV);
    expect(build.mock.calls.length).toBe(1);
    expect(next).toEqual(control.frame(336, ENV));
  } finally {
    build.mockRestore();
    draw.mockRestore();
  }
});
