import { BODIES, EYE_STYLES, WORLDS } from "../../config/presets.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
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
const env = (look: { x: number; y: number } | null) => ({ look, lastActivity: 0 });

test("the shared controller renders fixed and jittering attention identically", () => {
  const fixed = new AvatarController(3, INPUT, 0);
  const jitter = new AvatarController(3, INPUT, 0);
  for (let now = 0; now <= 2800; now += 16) {
    expect(
      jitter.frame(
        now,
        env({
          x: 0.6 + Math.sin(now) * 0.01,
          y: 0.2 + Math.sin(now * 0.7) * 0.01,
        }),
      ),
    ).toEqual(fixed.frame(now, env({ x: 0.6, y: 0.2 })));
  }
});

test("loss and rapid reacquisition move from the displayed pose and converge to the latest target", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  const latest = new AvatarController(1, INPUT, 0);
  let before = avatar.frame(0, env({ x: 0.7, y: 0.2 }));
  for (let now = 16; now <= 960; now += 16) before = avatar.frame(now, env({ x: 0.7, y: 0.2 }));
  expect(avatar.frame(960, env(null)).eyes).toEqual(before.eyes);
  let previous = before.eyes[0].glint.x;
  for (let now = 976; now <= 2400; now += 16) {
    const look = now < 1040 ? null : { x: now < 1088 ? 0.3 : -0.7, y: -0.2 };
    const frame = avatar.frame(now, env(look));
    const reference = latest.frame(now, env({ x: -0.7, y: -0.2 }));
    expect(Math.abs(frame.eyes[0].glint.x - previous)).toBeLessThan(2);
    previous = frame.eyes[0].glint.x;
    if (now === 2400) {
      expect(Math.abs(frame.eyes[0].glint.x - reference.eyes[0].glint.x)).toBeLessThan(0.1);
      expect(before.eyes[0].glint.x - frame.eyes[0].glint.x).toBeGreaterThan(8);
    }
  }
});

test("reading and searching retain their task-specific gaze despite an environment target", () => {
  for (const mood of ["reading", "searching"] as const) {
    const task = new AvatarController(5, { ...INPUT, mood }, 0);
    const supplied = new AvatarController(5, { ...INPUT, mood }, 0);
    for (let now = 0; now <= 8000; now += 16) {
      expect(supplied.frame(now, env({ x: Math.sin(now / 700), y: 0.8 }))).toEqual(
        task.frame(now, env(null)),
      );
    }
  }
});

test("an attentive mood transition cannot spin away from an explicit target", () => {
  const input: ControllerInput = { ...INPUT, mood: "waiting", ambient: "lively" };
  const avatar = new AvatarController(3, input, 0);
  for (let now = 0; now <= 1000; now += 16) avatar.frame(now, env({ x: 0.4, y: 0 }));
  avatar.update({ ...input, mood: "happy" }, 1000);
  let minOpacity = 1;
  for (let now = 1000; now <= 2000; now += 16) {
    const frame = avatar.frame(now, env({ x: 0.4, y: 0 }));
    if (now > 1300) minOpacity = Math.min(minOpacity, ...frame.eyes.map((eye) => eye.opacity));
  }
  expect(minOpacity).toBeGreaterThan(0.8);
});

test("acquiring a target blends out an already running automatic turn", () => {
  const input: ControllerInput = { ...INPUT, mood: "waiting" };
  const avatar = new AvatarController(3, input, 0);
  avatar.frame(0, env(null));
  avatar.update({ ...input, mood: "happy", ambient: "lively" }, 0);
  for (let now = 16; now <= 400; now += 16) avatar.frame(now, env(null));
  const before = avatar.frame(400, env(null));
  expect(Math.max(...before.eyes.map((eye) => eye.opacity))).toBeLessThan(0.2);
  const acquired = avatar.frame(400, env({ x: 0.3, y: 0 }));
  expect(acquired.matrix).toEqual(before.matrix);
  expect(acquired.eyes).toEqual(before.eyes);
  let settled = acquired;
  for (let now = 416; now <= 1200; now += 16) {
    settled = avatar.frame(now, env({ x: 0.3, y: 0 }));
  }
  expect(Math.min(...settled.eyes.map((eye) => eye.opacity))).toBeGreaterThan(0.8);
});

test("attention stays projected and finite across every body, eye style and world", () => {
  for (const body of BODIES) {
    for (const eyes of EYE_STYLES) {
      for (const world of WORLDS) {
        const input: ControllerInput = {
          ...INPUT,
          body,
          eyes,
          world,
          mood: "waiting",
          ambient: "lively",
        };
        const avatar = new AvatarController(3, input, 0);
        let previous = avatar.frame(0, env({ x: 0.4, y: 0.2 }));
        let directedFrames = 0;
        for (let now = 16; now <= 12000; now += 16) {
          let look: { x: number; y: number } | null;
          if (now < 1000) {
            look = { x: 0.4 + Math.sin(now) * 0.01, y: 0.2 };
          } else if (now < 2000) {
            look = { x: 0.4 - (now - 1000) / 1000, y: 0.2 };
          } else if (now < 2300) {
            look = null;
          } else {
            look = { x: -0.6, y: -0.2 };
          }
          const frame = avatar.frame(now, env(look));
          if (look && now > 400) {
            directedFrames++;
            expect(Math.min(...frame.eyes.map((eye) => eye.opacity))).toBeGreaterThan(0.8);
          }
          if (now % 160 === 0) {
            expect(frame.matrix.every(Number.isFinite)).toBe(true);
            expect(frame.body).not.toMatch(/NaN|Infinity/);
            expect(frame.transform).not.toMatch(/NaN|Infinity/);
            for (const [i, eye] of frame.eyes.entries()) {
              expect(eye.d).not.toMatch(/NaN|Infinity/);
              expect([eye.glint.x, eye.glint.y, eye.strokeWidth].every(Number.isFinite)).toBe(true);
              expect(Math.abs(eye.glint.x - previous.eyes[i]!.glint.x)).toBeLessThan(3);
            }
          }
          previous = frame;
        }
        expect(directedFrames).toBeGreaterThan(600);
      }
    }
  }
});
