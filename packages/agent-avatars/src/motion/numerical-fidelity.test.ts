import { BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { bodyGeometry } from "../geometry/bodies.ts";
import { bodyDetails } from "../geometry/details.ts";
import { radialPath, fmt } from "../geometry/path.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { BODY_RADIUS, buildFrame, type EyeFrame, type FrameInput } from "./frame/frame.ts";
import * as matrices from "./frame/matrix.ts";
import { NEUTRAL_POSE, type EyeKind } from "./pose.ts";
import { eyeStyleFrames, eyeStyleRuns, Violations } from "./test-support.ts";
import { expect, spyOn, test } from "bun:test";

const KINDS: EyeKind[] = ["open", "closed", "happy", "heart", "spiral", "squeeze"];
const INPUT: ControllerInput = {
  mood: "listening",
  body: "lumen",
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
  details: bodyDetails(body),
  detailVisibility: 1,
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

test("30 moving frames project both eyes and lighting within seven cosines per frame", () => {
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
    expect(frames[0]!.light).not.toEqual(frames[29]!.light);
    expect(calls).toBeLessThanOrEqual(210);
  } finally {
    cos.mockRestore();
  }
});

test("body matrices match SVG pivot transforms without intermediate matrix products", () => {
  const input = fixture("circle");
  const compose = matrices.compose;
  const products = spyOn(matrices, "compose");
  try {
    for (const world of WORLDS) {
      for (const degrees of [-177, -20, 0, 40, 120]) {
        const pose = { ...input.pose, roll: (degrees * Math.PI) / 180, squashX: 1.1, squashY: 0.8 };
        const frame = buildFrame({ ...input, world, pose });
        const pivot = world === "floor" ? BODY_RADIUS : 0;
        expect(frame.matrix).toEqual(
          compose(
            matrices.translation(0, 1),
            matrices.rotation(degrees),
            matrices.translation(0, pivot),
            matrices.scaling(1.1, 0.8),
            matrices.translation(0, -pivot),
          ),
        );
      }
    }
    expect(products.mock.calls.length).toBe(0);
  } finally {
    products.mockRestore();
  }
});

/** The parts of an eye that reach outside the Lumen core; empty when the eye fits. */
function outsideCore(eye: EyeFrame): string[] {
  const radius = bodyGeometry("lumen").radii[0]! * BODY_RADIUS;
  const points = eye.d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const outside: string[] = [];
  // Eye paths use absolute M/L/Q/C coordinates. Their control hull plus stroke
  // bounds the painted path, not just its center or an opacity-masked fragment.
  for (let i = 0; i < points.length; i += 2) {
    const reach = Math.hypot(points[i]!, points[i + 1]!) + eye.strokeWidth / 2;
    if (!(reach <= radius)) outside.push(`point ${i / 2} reaches ${reach} > ${radius}`);
  }
  const glint = Math.hypot(eye.glint.x, eye.glint.y) + eye.glint.r;
  if (!(glint <= radius)) outside.push(`glint reaches ${glint} > ${radius}`);
  return outside;
}

function assertInsideCore(eye: EyeFrame) {
  expect(outsideCore(eye)).toEqual([]);
}

test("the reported strong-gaze Lumen eye path, including its edge, stays inside the core", () => {
  const frame = new AvatarController(1, INPUT, 0).still(0, {
    ...ENV,
    look: { x: 1, y: 1 },
  });
  expect(frame.eyes[1].opacity).toBe(1);
  for (const eye of frame.eyes) assertInsideCore(eye);
});

test("all Lumen eye styles and expressions fit the actual core through gaze and head rotation", () => {
  for (const eyes of EYE_STYLES) {
    for (const eyeKind of KINDS) {
      for (const eyeScale of [1, 1.6]) {
        for (const [gazeX, gazeY, yaw, pitch] of [
          [0, 0, 0, 0],
          [1, 1, 0.32, 0.42],
          [-1, -1, -0.32, -0.42],
          [1, -1, 1.2, -0.8],
          [-1, 1, -1.2, 0.8],
          [0, 0, Math.PI, 0],
          [0, 0, 0, Math.PI],
        ]) {
          const input = fixture("lumen");
          const frame = buildFrame({
            ...input,
            eyes,
            eyeKind,
            eyeSpin: 1.7,
            pose: {
              ...input.pose,
              gazeX: gazeX!,
              gazeY: gazeY!,
              yaw: yaw!,
              pitch: pitch!,
              eyeScale,
            },
          });
          for (const eye of frame.eyes) {
            expect(eye.d).not.toMatch(/NaN|Infinity/);
            assertInsideCore(eye);
          }
        }
      }
    }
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

test("emitted SVG transforms and the shared matrix agree while preserving the floor pivot", () => {
  for (const body of BODIES) {
    const input = fixture(body);
    const geometry = bodyGeometry(body);
    for (const roll of [0, 0.137, -0.081]) {
      const frame = buildFrame({
        ...input,
        pose: { ...input.pose, squashX: 0.99427, squashY: 1.00736, roll },
      });
      const values = frame.transform.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      const [tx, ty, degrees, , pivot, sx, sy] = values;
      const angle = (degrees! * Math.PI) / 180;
      for (const [x, y] of [
        [0, 0],
        [-33, -33],
        [33, 33],
        [0, fmt(geometry.bottom * BODY_RADIUS)],
      ]) {
        const px = x! * sx!;
        const py = (y! - pivot!) * sy! + pivot!;
        const expectedX = tx! + px * Math.cos(angle) - py * Math.sin(angle);
        const expectedY = ty! + px * Math.sin(angle) + py * Math.cos(angle);
        const [a, b, c, d, e, f] = frame.matrix;
        expect(Math.abs(a * x! + c * y! + e - expectedX)).toBeLessThan(0.004);
        expect(Math.abs(b * x! + d * y! + f - expectedY)).toBeLessThan(0.004);
      }
      if (roll === 0) {
        const bottom = fmt(geometry.bottom * BODY_RADIUS);
        expect(Math.abs(frame.matrix[3] * bottom + frame.matrix[5] - (ty! + bottom))).toBeLessThan(
          0.004,
        );
      }
      expect(Number(sx)).toBe(0.9943);
      expect(Number(sy)).toBe(1.0074);
    }
  }
});

// One test per body keeps each test well inside the timeout.
test.each(BODIES)(
  "every %s variant keeps every eye path finite during held attention, an orbit and return",
  (body) => {
    const violations = new Violations();
    const rendered = eyeStyleFrames();
    try {
      for (const world of WORLDS) {
        for (const run of eyeStyleRuns(body, `fidelity:${world}`)) {
          // A run renders its eye styles; motion does not depend on them.
          const named = run.styles.length > 1 ? "every eye style" : run.styles[0];
          const avatar = new AvatarController(
            1,
            { ...INPUT, body, eyes: run.styles[0]!, world },
            0,
            run.lumenRandom,
          );
          const env = { ...ENV, look: { x: 1, y: 1 } };
          for (let now = 0; now <= 4800; now += 16) {
            if (now === 1024) avatar.play("orbit", now);
            const frame = avatar.frame(now, env);
            if (now % 80 !== 0) continue;
            const at = `${body}/${named}/${world}${run.label} at ${now}ms`;
            violations.check(frame.matrix.every(Number.isFinite), () => `${at}: matrix`);
            for (const { eyes, frame: styled } of rendered.render(frame, run.styles)) {
              for (const [i, eye] of styled.eyes.entries()) {
                const where = `${body}/${eyes}/${world}${run.label} at ${now}ms, eye ${i}`;
                violations.check(!/NaN|Infinity/.test(eye.d), () => `${where}: ${eye.d}`);
                if (body === "lumen") {
                  for (const outside of outsideCore(eye))
                    violations.list.push(`${where}: ${outside}`);
                }
              }
            }
          }
          // A held frame is the stored frame object, whatever its eye style.
          const held = avatar.still(4804, env);
          violations.check(
            Bun.deepEquals(avatar.still(60000, env), held),
            () => `${body}/${named}/${world}${run.label}: still after a long pause`,
          );
          violations.check(
            Bun.deepEquals(avatar.frame(60004, env), held),
            () => `${body}/${named}/${world}${run.label}: first resumed frame`,
          );
        }
      }
    } finally {
      rendered.restore();
    }
    expect(violations.list).toEqual([]);
  },
);
