import { BODIES, WORLDS, type AmbientLevel } from "../config/presets.ts";
import { bodyGeometry } from "../geometry/bodies.ts";
import { bodyDetails } from "../geometry/details.ts";
import { radialPath, fmt } from "../geometry/path.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { BODY_RADIUS, buildFrame, type Frame, type FrameInput } from "./frame/frame.ts";
import { NEUTRAL_POSE } from "./pose.ts";
import { eyeStyleFrames, eyeStyleRuns, pathExtent, Violations } from "./test-support.ts";
import { expect, test } from "bun:test";

const INPUT: ControllerInput = {
  mood: "focused",
  body: "circle",
  eyes: "round",
  world: "space",
  ambient: "subtle",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
const position = (frame: Frame) => {
  const match = /^translate\(([-\d.]+) ([-\d.]+)\)/.exec(frame.transform)!;
  return { x: Number(match[1]), y: Number(match[2]) };
};
const scaleX = (frame: Frame) => Number(/scale\(([-\d.]+)/.exec(frame.transform)![1]);

test("off space presence is a quiet baseline, not a full unprompted excursion", () => {
  const avatar = new AvatarController(1, { ...INPUT, ambient: "off" }, 0);
  const floor = new AvatarController(1, { ...INPUT, ambient: "off", world: "floor" }, 0);
  for (let now = 0; now <= 20000; now += 16) {
    const frame = avatar.frame(now, ENV);
    const baseline = floor.frame(now, ENV);
    const p = position(frame);
    expect(Math.hypot(p.x, p.y - 1)).toBeLessThan(1.1);
    expect(Math.abs(scaleX(frame) / scaleX(baseline) - 1)).toBeLessThan(0.016);
  }
});

for (const ambient of ["subtle", "lively"] as const) {
  test(`${ambient} travel has real rests and couples wider far travel to centered approaches`, () => {
    const avatar = new AvatarController(7, { ...INPUT, ambient }, 0);
    const floor = new AvatarController(7, { ...INPUT, ambient, world: "floor" }, 0);
    const trace: { now: number; speed: number; radius: number; z: number }[] = [];
    let previous = { x: 0, y: 1 };
    for (let now = 0; now <= 60000; now += 32) {
      const frame = avatar.frame(now, ENV);
      const baseline = floor.frame(now, ENV);
      const p = position(frame);
      if (now > 1000)
        trace.push({
          now,
          speed: Math.hypot(p.x - previous.x, p.y - previous.y) / 0.032,
          radius: Math.hypot(p.x, p.y - 1),
          z: scaleX(frame) / scaleX(baseline) - 1,
        });
      previous = p;
    }
    const peak = Math.max(...trace.map((p) => p.speed));
    expect(peak).toBeGreaterThan(1);
    let hold = 0;
    let longest = 0;
    for (const p of trace) {
      hold = p.speed < peak * 0.1 ? hold + 32 : 0;
      longest = Math.max(longest, hold);
    }
    expect(longest).toBeGreaterThanOrEqual(ambient === "subtle" ? 1800 : 800);
    const near = trace.filter((p) => p.z > 0.04);
    const far = trace.filter((p) => p.z < -0.08);
    expect(near.length).toBeGreaterThan(50);
    expect(far.length).toBeGreaterThan(50);
    const mean = (values: typeof trace) =>
      values.reduce((sum, p) => sum + p.radius, 0) / values.length;
    expect(mean(far)).toBeGreaterThan(mean(near) + 1);
    expect(Math.max(...trace.map((p) => p.z))).toBeGreaterThan(ambient === "subtle" ? 0.05 : 0.08);
    expect(Math.min(...trace.map((p) => p.z))).toBeLessThan(ambient === "subtle" ? -0.095 : -0.14);
  });
}

test("space depth scales about the body center while the floor contact pivot stays fixed", () => {
  for (const body of BODIES) {
    const geometry = bodyGeometry(body);
    const input: FrameInput = {
      body: radialPath(geometry.radii, BODY_RADIUS),
      details: bodyDetails(body),
      detailVisibility: 1,
      geometry,
      eyes: "round",
      world: "space",
      pose: { ...NEUTRAL_POSE, x: 2, hop: 3, z: 0.12 },
      eyeKind: "open",
      eyeVisibility: 1,
      eyeSpin: 0,
      openL: 1,
      openR: 1,
      eyeLift: 0,
      particles: null,
      particleAge: 1,
      t: 0,
    };
    const space = buildFrame(input);
    expect(space.matrix[4]).toBe(2);
    expect(space.matrix[5]).toBe(-2);
    const floor = buildFrame({ ...input, world: "floor" });
    const bottom = fmt(geometry.bottom * BODY_RADIUS);
    const baseY = fmt(1 + (1 - geometry.bottom) * BODY_RADIUS * 0.5 - 3);
    expect(Math.abs(floor.matrix[3] * bottom + floor.matrix[5] - baseY - bottom)).toBeLessThan(
      0.004,
    );
  }
});

test("attention settles wandering without a teleport, including rapidly replaced gaze targets", () => {
  const input: ControllerInput = { ...INPUT, mood: "listening", ambient: "lively" };
  const avatar = new AvatarController(3, input, 0);
  for (let now = 0; now <= 6000; now += 16) avatar.frame(now, ENV);
  const before = avatar.frame(6000, ENV);
  const env = { ...ENV, look: { x: 0.7, y: 0.2 } };
  expect(avatar.frame(6000, env).matrix).toEqual(before.matrix);
  let previous = position(before);
  for (let now = 6016; now <= 11000; now += 16) {
    env.look = { x: Math.sin(now / 140) * 0.7, y: 0.2 };
    const p = position(avatar.frame(now, env));
    expect(Math.hypot(p.x - previous.x, p.y - previous.y)).toBeLessThan(0.6);
    if (now > 9000) expect(Math.hypot(p.x, p.y - 1)).toBeLessThan(0.3);
    previous = p;
  }
  for (let now = 11008; now <= 15000; now += 16) {
    const p = position(avatar.frame(now, ENV));
    expect(Math.hypot(p.x - previous.x, p.y - previous.y)).toBeLessThan(0.6);
    previous = p;
  }
});

test("explicit depth gestures keep their range without stacking a full wandering depth excursion", () => {
  const input: ControllerInput = { ...INPUT, mood: "listening", ambient: "lively" };
  const space = new AvatarController(3, input, 0);
  const floor = new AvatarController(3, { ...input, world: "floor" }, 0);
  for (let now = 0; now <= 6000; now += 16) {
    space.frame(now, ENV);
    floor.frame(now, ENV);
  }
  space.play("swoop", 6000);
  floor.play("swoop", 6000);
  let maximum = 0;
  for (let elapsed = 16; elapsed <= 4000; elapsed += 16) {
    const frame = space.frame(6000 + elapsed, ENV);
    const baseline = floor.frame(6000 + elapsed, ENV);
    if (elapsed >= 600 && elapsed <= 1000) {
      expect(Math.abs(scaleX(frame) / scaleX(baseline) - 1)).toBeLessThan(0.025);
    }
    maximum = Math.max(maximum, scaleX(frame));
  }
  expect(maximum).toBeGreaterThan(1.4);
});

test("space presence is seed-repeatable and freezes its complete travel/rest phase", () => {
  const first = new AvatarController(7, INPUT, 0);
  const second = new AvatarController(7, INPUT, 0);
  const different = new AvatarController(8, INPUT, 0);
  let separation = 0;
  for (let now = 0; now <= 4000; now += 16) {
    const frame = first.frame(now, ENV);
    expect(second.frame(now, ENV)).toEqual(frame);
    separation = Math.max(
      separation,
      Math.abs(position(frame).x - position(different.frame(now, ENV)).x),
    );
  }
  expect(separation).toBeGreaterThan(0.5);
  const frozen = first.still(4004, ENV);
  expect(first.still(60000, ENV)).toEqual(frozen);
  expect(first.frame(60004, ENV)).toEqual(frozen);
  for (let elapsed = 16; elapsed <= 8000; elapsed += 16) {
    expect(first.frame(60004 + elapsed, ENV)).toEqual(second.frame(4000 + elapsed, ENV));
  }
});

// One test per ambient level, body, world and run keeps each test well inside the timeout.
for (const ambient of ["off", "subtle", "lively"] satisfies AmbientLevel[]) {
  for (const body of BODIES) {
    for (const world of WORLDS) {
      for (const run of eyeStyleRuns(body, `presence:${ambient}:${world}`)) {
        // A run renders its eye styles; position and scale do not depend on them.
        const styles = run.styles.length > 1 ? "every eye style" : run.styles[0];
        test(`${ambient} autonomous presence stays finite and bounded: ${body}/${styles}/${world}${run.label}`, () => {
          const violations = new Violations();
          const rendered = eyeStyleFrames();
          try {
            const avatar = new AvatarController(
              7,
              { ...INPUT, mood: "waiting", body, eyes: run.styles[0]!, ambient, world },
              0,
              run.lumenRandom,
            );
            let maxRadius = 0;
            let minScale = Infinity;
            let maxScale = 0;
            for (let now = 0; now <= 40000; now += 40) {
              const frame = avatar.frame(now, ENV);
              const p = position(frame);
              maxRadius = Math.max(maxRadius, Math.hypot(p.x, p.y - 1));
              minScale = Math.min(minScale, scaleX(frame));
              maxScale = Math.max(maxScale, scaleX(frame));
              if (now % 200 !== 0) continue;
              const checkPath = (path: string, at: string) => {
                violations.check(!/NaN|Infinity|undefined/.test(path), () => `${at}: path ${path}`);
                const extent = pathExtent(path);
                violations.check(extent < 60, () => `${at}: path extent ${extent}`);
              };
              // Everything except the eyes is the same for every eye style.
              const at = `${body}/${styles}/${world}${run.label} at ${now}ms`;
              violations.check(frame.matrix.every(Number.isFinite), () => `${at}: matrix`);
              violations.check(
                !/NaN|Infinity|undefined/.test(frame.transform),
                () => `${at}: transform ${frame.transform}`,
              );
              for (const path of [frame.body, ...frame.details.map((detail) => detail.d)]) {
                checkPath(path, at);
              }
              violations.check(
                Bun.deepEquals(frame.details, bodyDetails(body)),
                () => `${at}: details`,
              );
              violations.check(
                frame.detailOpacity >= 0 && frame.detailOpacity <= 1,
                () => `${at}: detail opacity ${frame.detailOpacity}`,
              );
              violations.check(
                (frame.shadow.opacity === 0) === (world === "space"),
                () => `${at}: shadow opacity ${frame.shadow.opacity}`,
              );
              for (const { eyes, frame: styled } of rendered.render(frame, run.styles)) {
                for (const eye of styled.eyes)
                  checkPath(eye.d, `${body}/${eyes}/${world}${run.label} at ${now}ms`);
              }
            }
            const all = `${body}/${styles}/${world}${run.label}`;
            violations.check(maxRadius < 14, () => `${all}: radius ${maxRadius}`);
            violations.check(minScale > 0.65, () => `${all}: minimum scale ${minScale}`);
            violations.check(maxScale < 1.3, () => `${all}: maximum scale ${maxScale}`);
          } finally {
            rendered.restore();
          }
          expect(violations.list).toEqual([]);
        });
      }
    }
  }
}

test("changing ambient levels eases to a quiet baseline and resumes travel without a jump", () => {
  const avatar = new AvatarController(7, { ...INPUT, ambient: "lively" }, 0);
  const floor = new AvatarController(7, { ...INPUT, ambient: "lively", world: "floor" }, 0);
  let previous = avatar.frame(0, ENV);
  for (let now = 16; now <= 22000; now += 16) {
    if (now === 4000 || now === 10000) {
      const ambient = now === 4000 ? "off" : "subtle";
      avatar.update({ ...INPUT, ambient }, now);
      floor.update({ ...INPUT, ambient, world: "floor" }, now);
    }
    const frame = avatar.frame(now, ENV);
    const baseline = floor.frame(now, ENV);
    const p = position(frame);
    const before = position(previous);
    expect(Math.hypot(p.x - before.x, p.y - before.y)).toBeLessThan(0.3);
    expect(Math.abs(scaleX(frame) - scaleX(previous))).toBeLessThan(0.01);
    if (now >= 6500 && now < 10000) {
      expect(Math.hypot(p.x, p.y - 1)).toBeLessThan(1.1);
      expect(Math.abs(scaleX(frame) / scaleX(baseline) - 1)).toBeLessThan(0.02);
    }
    previous = frame;
  }
});
