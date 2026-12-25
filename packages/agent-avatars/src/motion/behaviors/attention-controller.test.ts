import { AVAILABLE_BODIES, EYE_STYLES, WORLDS } from "../../config/presets.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { eyeBounds, eyeStyleFrames, frameMatrix, Violations } from "../test-support.ts";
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
  let previous = eyeBounds(before.eyes[0]).cx;
  for (let now = 976; now <= 2400; now += 16) {
    const look = now < 1040 ? null : { x: now < 1088 ? 0.3 : -0.7, y: -0.2 };
    const frame = avatar.frame(now, env(look));
    const reference = latest.frame(now, env({ x: -0.7, y: -0.2 }));
    const cx = eyeBounds(frame.eyes[0]).cx;
    expect(Math.abs(cx - previous)).toBeLessThan(2);
    previous = cx;
    if (now === 2400) {
      expect(Math.abs(cx - eyeBounds(reference.eyes[0]).cx)).toBeLessThan(0.1);
      expect(eyeBounds(before.eyes[0]).cx - cx).toBeGreaterThan(8);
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
  expect(acquired.transform).toBe(before.transform);
  expect(acquired.eyes).toEqual(before.eyes);
  let settled = acquired;
  for (let now = 416; now <= 1200; now += 16) {
    settled = avatar.frame(now, env({ x: 0.3, y: 0 }));
  }
  expect(Math.min(...settled.eyes.map((eye) => eye.opacity))).toBeGreaterThan(0.8);
});

// One test per body and world keeps each test well inside the timeout.
for (const body of AVAILABLE_BODIES) {
  for (const world of WORLDS) {
    test(`attention stays projected and finite: ${body}/every eye style/${world}`, () => {
      const violations = new Violations();
      const rendered = eyeStyleFrames();
      try {
        const input: ControllerInput = {
          ...INPUT,
          body,
          eyes: EYE_STYLES[0],
          world,
          mood: "waiting",
          ambient: "lively",
        };
        const avatar = new AvatarController(3, input, 0);
        let previous = rendered.render(avatar.frame(0, env({ x: 0.4, y: 0.2 })));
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
          const current = rendered.render(frame);
          if (look && now > 400) directedFrames++;
          if (now % 160 === 0) {
            const at = `${body}/every eye style/${world} at ${now}ms`;
            violations.check(frameMatrix(frame).every(Number.isFinite), () => `${at}: transform`);
            violations.check(!/NaN|Infinity/.test(frame.body), () => `${at}: body ${frame.body}`);
            violations.check(
              !/NaN|Infinity/.test(frame.transform),
              () => `${at}: transform ${frame.transform}`,
            );
          }
          for (const [s, { eyes, frame: styled }] of current.entries()) {
            const at = `${body}/${eyes}/${world} at ${now}ms`;
            if (look && now > 400) {
              const opacity = Math.min(...styled.eyes.map((eye) => eye.opacity));
              violations.check(opacity > 0.8, () => `${at}: eye opacity ${opacity}`);
            }
            if (now % 160 !== 0) continue;
            for (const [i, eye] of styled.eyes.entries()) {
              violations.check(!/NaN|Infinity/.test(eye.d), () => `${at}: eye ${eye.d}`);
              const bounds = eyeBounds(eye);
              violations.check(
                [bounds.cx, bounds.cy, eye.strokeWidth].every(Number.isFinite),
                () => `${at}: eye values`,
              );
              const step = Math.abs(bounds.cx - eyeBounds(previous[s]!.frame.eyes[i]!).cx);
              violations.check(step < 3, () => `${at}: eye ${i} step ${step}`);
            }
          }
          previous = current;
        }
        violations.check(
          directedFrames > 600,
          () => `${body}/every eye style/${world}: ${directedFrames} directed frames`,
        );
      } finally {
        rendered.restore();
      }
      expect(violations.list).toEqual([]);
    });
  }
}
