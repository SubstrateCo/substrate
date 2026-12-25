import { AVAILABLE_BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { bodyGeometry } from "../geometry/bodies.ts";
import { radialPath, fmt } from "../geometry/path.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { BODY_RADIUS, buildFrame, type FrameInput } from "./frame/frame.ts";
import { NEUTRAL_POSE } from "./pose.ts";
import { eyeStyleFrames, frameMatrix, Violations } from "./test-support.ts";
import { expect, spyOn, test } from "bun:test";

const INPUT: ControllerInput = {
  mood: "listening",
  body: "circle",
  eyes: "tall",
  world: "floor",
  ambient: "off",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
const fixture = (body: ControllerInput["body"]): FrameInput => ({
  body: radialPath(bodyGeometry(body).radii, BODY_RADIUS),
  geometry: bodyGeometry(body),
  eyes: "round",
  world: "floor",
  pose: { ...NEUTRAL_POSE },
  eyeKind: "open",
  eyeVisibility: 1,
  eyeSpin: 0,
  openL: 1,
  openR: 1,
  eyeLift: 0,
  particles: null,
  particleAge: 1,
  t: 0,
});

test("30 moving frames project both eyes within four cosines per frame", () => {
  const input = fixture("circle");
  const cos = spyOn(Math, "cos");
  try {
    const frames = Array.from({ length: 30 }, (_, i) =>
      buildFrame({ ...input, pose: { ...input.pose, yaw: i / 100, roll: i / 80 } }),
    );
    const calls = cos.mock.calls.length;
    for (const side of [0, 1]) {
      expect(new Set(frames.map((frame) => frame.eyes[side]!.d)).size).toBe(30);
    }
    expect(calls).toBeLessThanOrEqual(120);
  } finally {
    cos.mockRestore();
  }
});

test("breathing at 240px has fine scale steps instead of long holds and pixel-sized jumps", () => {
  const avatar = new AvatarController(1, { ...INPUT, body: "circle" }, 0);
  const pairs = new Set<string>();
  const holds: number[] = [];
  let previous = "";
  let since = 2000;
  let previousY = 1;
  let largestPixelStep = 0;
  for (let now = 0; now <= 3600; now += 8) {
    const frame = avatar.frame(now, ENV);
    const match = /scale\(([-\d.]+) ([-\d.]+)\)/.exec(frame.transform)!;
    if (now < 2000) continue;
    const pair = `${match[1]},${match[2]}`;
    pairs.add(pair);
    if (previous && pair !== previous) {
      holds.push(now - since);
      since = now;
    }
    if (previous)
      largestPixelStep = Math.max(
        largestPixelStep,
        Math.abs(Number(match[2]) - previousY) * 66 * 2.4,
      );
    previousY = Number(match[2]);
    previous = pair;
  }
  holds.sort((a, b) => a - b);
  expect(pairs.size).toBeGreaterThan(80);
  expect(holds[Math.floor(holds.length / 2)]).toBeLessThanOrEqual(16);
  expect(largestPixelStep).toBeLessThan(0.1);
});

test("emitted SVG transforms preserve the floor pivot and scale precision", () => {
  for (const body of AVAILABLE_BODIES) {
    const input = fixture(body);
    const geometry = bodyGeometry(body);
    for (const roll of [0, 0.137, -0.081]) {
      const frame = buildFrame({
        ...input,
        pose: { ...input.pose, squashX: 0.99427, squashY: 1.00736, roll },
      });
      const values = frame.transform.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      const [, ty, , , , sx, sy] = values;
      const matrix = frameMatrix(frame);
      if (roll === 0) {
        const bottom = fmt(geometry.bottom * BODY_RADIUS);
        expect(Math.abs(matrix[3] * bottom + matrix[5] - (ty! + bottom))).toBeLessThan(0.004);
      }
      expect(Number(sx)).toBe(0.9943);
      expect(Number(sy)).toBe(1.0074);
    }
  }
});

// One test per body keeps each test well inside the timeout.
test.each(AVAILABLE_BODIES)(
  "every %s variant keeps every eye path finite during held attention, an orbit and return",
  (body) => {
    const violations = new Violations();
    const rendered = eyeStyleFrames();
    try {
      for (const world of WORLDS) {
        const avatar = new AvatarController(1, { ...INPUT, body, eyes: EYE_STYLES[0], world }, 0);
        const env = { ...ENV, look: { x: 1, y: 1 } };
        for (let now = 0; now <= 4800; now += 16) {
          if (now === 1024) avatar.play("orbit", now);
          const frame = avatar.frame(now, env);
          if (now % 80 !== 0) continue;
          const at = `${body}/every eye style/${world} at ${now}ms`;
          violations.check(frameMatrix(frame).every(Number.isFinite), () => `${at}: transform`);
          for (const { eyes, frame: styled } of rendered.render(frame)) {
            for (const [i, eye] of styled.eyes.entries()) {
              const where = `${body}/${eyes}/${world} at ${now}ms, eye ${i}`;
              violations.check(!/NaN|Infinity/.test(eye.d), () => `${where}: ${eye.d}`);
            }
          }
        }
        // A held frame is the stored frame object, whatever its eye style.
        const held = avatar.still(4804, env);
        violations.check(
          Bun.deepEquals(avatar.still(60000, env), held),
          () => `${body}/every eye style/${world}: still after a long pause`,
        );
        violations.check(
          Bun.deepEquals(avatar.frame(60004, env), held),
          () => `${body}/every eye style/${world}: first resumed frame`,
        );
      }
    } finally {
      rendered.restore();
    }
    expect(violations.list).toEqual([]);
  },
);
