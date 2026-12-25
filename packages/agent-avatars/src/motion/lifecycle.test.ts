import { AVAILABLE_BODIES, EYE_STYLES, MOODS, WORLDS } from "../config/presets.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { eyeStyleFrames, frameMatrix, Violations } from "./test-support.ts";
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

test("pause holds the exact last displayed jump, turn, wink, blink and expression transition", () => {
  for (const scenario of ["jump", "spin", "wink", "blink", "swap"] as const) {
    for (const pause of [5, 600000]) {
      const input: ControllerInput = { ...INPUT, body: "blob", world: "space" };
      const avatar = new AvatarController(1, input, 0);
      const control = new AvatarController(1, input, 0);
      avatar.frame(0, ENV);
      control.frame(0, ENV);
      let at = 120;
      if (scenario === "blink") at = 2400;
      else if (scenario === "swap") {
        at = 40;
        avatar.update({ ...input, mood: "love" }, 0);
        control.update({ ...input, mood: "love" }, 0);
      } else {
        avatar.play(scenario, 0);
        control.play(scenario, 0);
      }
      for (let now = 4; now <= at; now += 4) {
        avatar.frame(now, ENV);
        control.frame(now, ENV);
      }
      const displayed = avatar.frame(at, ENV);
      expect(avatar.still(at + 1, ENV)).toEqual(displayed);
      avatar.update(
        { ...(scenario === "swap" ? { ...input, mood: "love" as const } : input) },
        at + 2,
      );
      expect(avatar.still(at + pause, ENV)).toEqual(displayed);
      const resumed = at + pause + 1;
      expect(avatar.frame(resumed, ENV)).toEqual(displayed);
      for (let elapsed = 4; elapsed <= 400; elapsed += 4) {
        expect(avatar.frame(resumed + elapsed, ENV)).toEqual(control.frame(at + elapsed, ENV));
      }
    }
  }
});

test("initial still poses preserve every semantic mood and remain fully stable", () => {
  for (const mood of MOODS) {
    const avatar = new AvatarController(3, { ...INPUT, mood, body: "blob", world: "space" }, 0);
    const first = avatar.still(0, ENV);
    expect(avatar.currentMood).toBe(mood);
    expect(first.body.length).toBeGreaterThan(20);
    const firstMatrix = frameMatrix(first);
    expect(firstMatrix.every(Number.isFinite)).toBe(true);
    for (const now of [4, 300, 10000, 600000]) expect(avatar.still(now, ENV)).toEqual(first);
    expect(avatar.frame(600004, ENV)).toEqual(first);
    const next = avatar.frame(600020, ENV);
    const nextMatrix = frameMatrix(next);
    expect(nextMatrix.every(Number.isFinite)).toBe(true);
    expect(next.body).not.toMatch(/NaN|Infinity/);
    expect(
      Math.max(...nextMatrix.map((value, i) => Math.abs(value - firstMatrix[i]!))),
    ).toBeLessThan(0.5);
  }
});

test("semantic changes while paused update once, then hold without refresh drift", () => {
  const avatar = new AvatarController(3, INPUT, 0);
  let input = INPUT;
  let previous = avatar.still(0, ENV);
  for (const change of [
    { mood: "happy" as const },
    { body: "hexagon" as const },
    { eyes: "tall" as const },
    { world: "space" as const },
  ]) {
    input = Object.assign({}, input, change);
    avatar.update(input, 10000);
    const changed = avatar.still(10000, ENV);
    expect(changed).not.toEqual(previous);
    if ("mood" in change) expect(changed.eyes.every((eye) => eye.stroked)).toBe(true);
    if ("body" in change) expect(changed.body).not.toBe(previous.body);
    if ("eyes" in change) expect(changed.eyes[0].d).not.toBe(previous.eyes[0].d);
    if ("world" in change) expect(changed.transform).toContain("translate(0 0) scale(");
    for (const now of [10001, 50000, 600000]) {
      avatar.update({ ...input }, now);
      expect(avatar.still(now, ENV)).toEqual(changed);
    }
    previous = changed;
  }
  expect(avatar.frame(700000, ENV)).toEqual(previous);
  const next = avatar.frame(700016, ENV);
  const previousMatrix = frameMatrix(previous);
  expect(
    Math.max(...frameMatrix(next).map((value, i) => Math.abs(value - previousMatrix[i]!))),
  ).toBeLessThan(0.5);
});

test("paused timestamped commands are not queued, and commands after resume are translated once", () => {
  const avatar = new AvatarController(1, INPUT, 0);
  const control = new AvatarController(1, INPUT, 0);
  for (let now = 0; now <= 320; now += 4) {
    avatar.frame(now, ENV);
    control.frame(now, ENV);
  }
  const frozen = avatar.still(324, ENV);
  for (const now of [10000, 20000, 30000, 40000]) {
    avatar.play("spin", now);
    avatar.poke(0.5, 0.5, now);
    avatar.setHover({ x: 0.5, y: 0 }, now);
    avatar.setHover(null, now);
    expect(avatar.still(now, ENV)).toEqual(frozen);
  }
  expect(avatar.frame(60000, ENV)).toEqual(frozen);
  for (let elapsed = 4; elapsed <= 600; elapsed += 4) {
    expect(avatar.frame(60000 + elapsed, ENV)).toEqual(control.frame(320 + elapsed, ENV));
  }
  avatar.play("jump", 60600);
  control.play("jump", 920);
  for (let elapsed = 4; elapsed <= 1100; elapsed += 4) {
    expect(avatar.frame(60600 + elapsed, ENV)).toEqual(control.frame(920 + elapsed, ENV));
  }
  avatar.poke(-0.3, 0.2, 61700);
  control.poke(-0.3, 0.2, 2020);
  for (let elapsed = 4; elapsed <= 1800; elapsed += 4) {
    expect(avatar.frame(61700 + elapsed, ENV)).toEqual(control.frame(2020 + elapsed, ENV));
  }
  for (const [i, x] of [-0.5, 0.5, -0.5, 0.5, -0.5].entries()) {
    avatar.setHover({ x, y: 0 }, 63500 + i * 100);
    control.setHover({ x, y: 0 }, 3820 + i * 100);
  }
  expect(avatar.frame(64000, ENV)).toEqual(control.frame(4320, ENV));
  avatar.update({ ...INPUT, body: "blob" }, 64000);
  control.update({ ...INPUT, body: "blob" }, 4320);
  for (let elapsed = 4; elapsed <= 1500; elapsed += 4) {
    expect(avatar.frame(64000 + elapsed, ENV)).toEqual(control.frame(4320 + elapsed, ENV));
  }
});

test("attention and ambient schedules resume from paused animation time rather than catching up", () => {
  for (const look of [null, { x: 0.6, y: 0.2 }]) {
    const input: ControllerInput = { ...INPUT, ambient: "subtle" };
    const environment = { ...ENV, look };
    const avatar = new AvatarController(1, input, 0);
    const control = new AvatarController(1, input, 0);
    for (let now = 0; now <= 3200; now += 4) {
      avatar.frame(now, environment);
      control.frame(now, environment);
    }
    const held = avatar.still(3204, environment);
    expect(avatar.still(600000, environment)).toEqual(held);
    expect(avatar.frame(600004, environment)).toEqual(held);
    for (let elapsed = 4; elapsed <= 10000; elapsed += 4) {
      expect(avatar.frame(600004 + elapsed, environment)).toEqual(
        control.frame(3200 + elapsed, environment),
      );
    }
  }
});

test("a second pause uses the current mapped animation phase rather than adding its offset twice", () => {
  const avatar = new AvatarController(
    7,
    { ...INPUT, world: "space", body: "blob", mood: "love" },
    0,
  );
  avatar.frame(0, ENV);
  for (let now = 4; now <= 320; now += 4) avatar.frame(now, ENV);
  const first = avatar.still(324, ENV);
  expect(avatar.frame(10000, ENV)).toEqual(first);
  for (let now = 10004; now <= 10320; now += 4) avatar.frame(now, ENV);
  const second = avatar.frame(10320, ENV);
  expect(second).not.toEqual(first);
  expect(avatar.still(10324, ENV)).toEqual(second);
  expect(avatar.still(20000, ENV)).toEqual(second);
  expect(avatar.frame(20004, ENV)).toEqual(second);
  expect(frameMatrix(avatar.frame(20008, ENV)).every(Number.isFinite)).toBe(true);
});

test("wall inactivity still controls sleep without advancing paused animation phases", () => {
  const input = { ...INPUT, mood: "waiting" as const, sleepAfter: 1000, drowsyFor: 500 };
  const avatar = new AvatarController(1, input, 0);
  avatar.frame(0, ENV);
  avatar.still(100, ENV);
  const sleeping = avatar.still(10000, ENV);
  expect(avatar.currentMood).toBe("asleep");
  expect(avatar.still(20000, ENV)).toEqual(sleeping);
  expect(avatar.frame(30000, { ...ENV, lastActivity: 29999 })).toEqual(sleeping);
  avatar.frame(30016, { ...ENV, lastActivity: 29999 });
  expect(avatar.currentMood).toBe("waiting");
});

// One test per body keeps each test well inside the timeout.
test.each(AVAILABLE_BODIES)(
  "every %s variant freezes its complete frame and resumes at the same animation phase",
  (body) => {
    const violations = new Violations();
    const rendered = eyeStyleFrames();
    try {
      for (const world of WORLDS) {
        // One run renders every eye style; motion and timing do not depend on it.
        const input: ControllerInput = { ...INPUT, body, eyes: EYE_STYLES[0], world, mood: "love" };
        const avatar = new AvatarController(7, input, 0);
        const control = new AvatarController(7, input, 0);
        avatar.frame(0, ENV);
        control.frame(0, ENV);
        avatar.play("spin", 0);
        control.play("spin", 0);
        for (let now = 4; now <= 320; now += 4) {
          avatar.frame(now, ENV);
          control.frame(now, ENV);
        }
        // A frozen frame is the stored frame object, whatever its eye style.
        const frame = avatar.frame(320, ENV);
        const where = `${body}/${world}`;
        violations.check(Bun.deepEquals(avatar.still(324, ENV), frame), () => `${where}: still`);
        violations.check(
          Bun.deepEquals(avatar.still(100000, ENV), frame),
          () => `${where}: still after a long pause`,
        );
        violations.check(
          Bun.deepEquals(avatar.frame(100004, ENV), frame),
          () => `${where}: first resumed frame`,
        );
        for (let elapsed = 4; elapsed <= 800; elapsed += 4) {
          const resumed = rendered.render(avatar.frame(100004 + elapsed, ENV));
          const controlled = rendered.render(control.frame(320 + elapsed, ENV));
          for (const [s, { eyes, frame: expected }] of controlled.entries()) {
            violations.check(
              Bun.deepEquals(resumed[s]!.frame, expected),
              () => `${body}/${eyes}/${world}: resumed frame ${elapsed}ms after the pause`,
            );
          }
        }
      }
    } finally {
      rendered.restore();
    }
    expect(violations.list).toEqual([]);
  },
);
