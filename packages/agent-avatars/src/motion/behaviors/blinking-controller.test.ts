import { seededRandom } from "../../config/generate.ts";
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
const ENV = { lastActivity: 0, look: null };

test("rendered blinks close faster than they reopen and briefly hold closed", () => {
  const avatar = new AvatarController(3, INPUT, 0);
  const dip: { now: number; radius: number }[] = [];
  let inside = false;
  for (let now = 0; now <= 8000; now += 4) {
    const radius = avatar.frame(now, ENV).eyes[0].glint.r;
    if (now > 500 && radius < 0.7) inside = true;
    if (inside) {
      dip.push({ now, radius });
      if (radius >= 0.7) break;
    }
  }
  expect(dip.length).toBeGreaterThan(5);
  const closed = dip.filter((sample) => sample.radius <= 0.18);
  expect(closed.length).toBeGreaterThan(3);
  const close = closed[0]!.now - dip[0]!.now;
  const reopen = dip[dip.length - 1]!.now - closed[closed.length - 1]!.now;
  expect(reopen).toBeGreaterThan(close * 1.5);
  expect(closed[closed.length - 1]!.now - closed[0]!.now).toBeGreaterThanOrEqual(16);
});

test("rendered blink clusters have at most two dips before a refractory interval", () => {
  for (let seed = 1; seed <= 16; seed++) {
    const avatar = new AvatarController(seed, INPUT, 0);
    let closed = false;
    let previous = -Infinity;
    let count = 0;
    for (let now = 0; now <= 30000; now += 8) {
      const eye = avatar.frame(now, ENV).eyes[0];
      const closing = eye.glint.opacity === 0;
      if (closing && !closed) {
        if (now - previous < 1000) count++;
        else count = 1;
        expect(count).toBeLessThanOrEqual(2);
        previous = now;
      }
      closed = closing;
    }
  }
});

test("an explicit wink is not obscured by a background blink or its queued second blink", () => {
  const avatar = new AvatarController(3, INPUT, 0);
  let start = 0;
  for (; start <= 8000; start += 4) {
    if (avatar.frame(start, ENV).eyes[0].glint.opacity === 0) break;
  }
  expect(start).toBeLessThan(8000);
  avatar.play("wink", start);
  let shut = false;
  for (let now = start; now <= start + 880; now += 4) {
    const frame = avatar.frame(now, ENV);
    // Release the existing closure once; do not start another background blink during the wink.
    if (now >= start + 100) expect(frame.eyes[0].glint.opacity).toBeGreaterThan(0.8);
    if (frame.eyes[1].glint.opacity === 0) shut = true;
  }
  expect(shut).toBe(true);
});

test("working and off-mode baseline blinks remain visible and finite for all 72 variants", () => {
  let seed = 0;
  for (const body of BODIES) {
    for (const eyes of EYE_STYLES) {
      for (const world of WORLDS) {
        const avatar = new AvatarController(
          ++seed,
          { ...INPUT, body, eyes, world, mood: "working" },
          0,
        );
        let closed = false;
        let previousOnset = -Infinity;
        let count = 0;
        let clusters = 0;
        let open = 0;
        for (let now = 0; now <= 12000; now += 8) {
          const frame = avatar.frame(now, ENV);
          const closing = frame.eyes[0].glint.opacity === 0;
          if (closing && !closed) {
            if (now - previousOnset < 1000) count++;
            else {
              if (Number.isFinite(previousOnset)) expect(now - previousOnset).toBeGreaterThan(2200);
              else {
                expect(now).toBeGreaterThanOrEqual(800);
                expect(now).toBeLessThanOrEqual(3340);
              }
              count = 1;
              clusters++;
            }
            expect(count).toBeLessThanOrEqual(2);
            previousOnset = now;
          }
          closed = closing;
          if (now > 1000 && !closing) open++;
          if (now % 160 !== 0 && !closing) continue;
          expect(frame.matrix.every(Number.isFinite)).toBe(true);
          expect(frame.body).not.toMatch(/NaN|Infinity/);
          for (const eye of frame.eyes) {
            expect(eye.d).not.toMatch(/NaN|Infinity/);
            expect(
              [eye.opacity, eye.glint.r, eye.glint.x, eye.glint.y].every(Number.isFinite),
            ).toBe(true);
            expect(eye.opacity).toBeGreaterThan(0.8);
          }
        }
        expect(clusters).toBeGreaterThanOrEqual(2);
        expect(open).toBeGreaterThan(1000);
      }
    }
  }
});

test("the reported 2400ms wink/expression handoff preserves the displayed eyes at the same timestamp", () => {
  for (const action of ["wink", "happy"] as const) {
    const avatar = new AvatarController(1, INPUT, 0);
    for (let now = 0; now <= 2400; now += 4) avatar.frame(now, ENV);
    const before = avatar.frame(2400, ENV);
    expect(before.eyes[0].glint.r).toBeLessThan(0.2);
    if (action === "wink") avatar.play("wink", 2400);
    else avatar.update({ ...INPUT, mood: "happy" }, 2400);
    expect(avatar.frame(2400, ENV)).toEqual(before);
  }
});

for (const [phase, offset] of [
  ["closing", 16],
  ["held", 52],
  ["reopening", 112],
] as const) {
  test(`${phase} blinks hand off without pops across all 72 variants`, () => {
    const first = Math.ceil((800 + seededRandom(1)() * 2500) / 4) * 4;
    const pathHeight = (path: string) => {
      const values = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      const ys = values.filter((_, i) => i % 2 === 1);
      return Math.max(...ys) - Math.min(...ys);
    };
    for (const body of BODIES) {
      for (const eyes of EYE_STYLES) {
        for (const world of WORLDS) {
          for (const action of ["wink", "happy"] as const) {
            const input: ControllerInput = { ...INPUT, body, eyes, world };
            const avatar = new AvatarController(1, input, 0);
            const at = first + offset;
            for (let now = 0; now < first - 160; now += 16) avatar.frame(now, ENV);
            for (let now = first - 160; now <= at; now += 4) avatar.frame(now, ENV);
            let previous = avatar.frame(at, ENV);
            if (action === "wink") avatar.play("wink", at);
            else avatar.update({ ...input, mood: "happy" }, at);
            expect(avatar.frame(at, ENV)).toEqual(previous);
            for (let now = at + 4; now <= at + 360; now += 4) {
              const frame = avatar.frame(now, ENV);
              for (const [i, eye] of frame.eyes.entries()) {
                const prior = previous.eyes[i]!;
                expect(Math.abs(eye.opacity - prior.opacity)).toBeLessThan(0.1);
                if (eye.opacity > 0.05 && prior.opacity > 0.05) {
                  expect(Math.abs(pathHeight(eye.d) - pathHeight(prior.d))).toBeLessThan(1.2);
                }
                expect(eye.d).not.toMatch(/NaN|Infinity/);
              }
              previous = frame;
            }
            if (action === "wink") expect(previous.eyes[0].glint.opacity).toBeGreaterThan(0.8);
            else expect(previous.eyes.every((eye) => eye.stroked && eye.opacity === 1)).toBe(true);
          }
        }
      }
    }
  });
}
