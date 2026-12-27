import { AVAILABLE_BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import type { Frame } from "./frame/frame.ts";
import { ENV, INPUT, eyeBounds, frameMatrix } from "./test-support.ts";
import { describe, expect, test } from "bun:test";

const input: ControllerInput = {
  ...INPUT,
  body: "prism",
  eyes: "tall",
  world: "space",
  mood: "waiting",
  drowsyFor: 500,
};
const finitePath = (path: string) => path.length > 0 && !/NaN|Infinity|undefined/.test(path);
const validFrame = (frame: Frame) => {
  expect(finitePath(frame.body)).toBe(true);
  expect(frameMatrix(frame).every(Number.isFinite)).toBe(true);
  for (const eye of frame.eyes) {
    expect(finitePath(eye.d)).toBe(true);
  }
};

describe("character bodies", () => {
  test("all available bodies render selected eyes in both worlds", () => {
    for (const body of AVAILABLE_BODIES) {
      for (const world of WORLDS) {
        const widths = EYE_STYLES.map((eyes) => {
          const frame = new AvatarController(4, { ...input, body, eyes, world }, 0).still(0, ENV);
          validFrame(frame);
          expect(frame.eyes.every((eye) => eye.opacity === 1)).toBe(true);
          return { eyes, width: eyeBounds(frame.eyes[1]).width };
        });
        expect(new Set(widths.map(({ width }) => width)).size).toBe(EYE_STYLES.length);
        expect(widths.sort((a, b) => a.width - b.width).map(({ eyes }) => eyes)).toEqual([
          "dot",
          "tall",
          "curious",
          "round",
          "square",
          "wide",
        ]);
      }
    }
  });

  test("every body pair morphs to a single finite closed outline", () => {
    for (const to of AVAILABLE_BODIES) {
      const target = new AvatarController(4, { ...input, body: to }, 0);
      for (let now = 0; now < 2032; now += 16) target.frame(now, ENV);
      const expected = target.frame(2032, ENV).body;
      for (const from of AVAILABLE_BODIES) {
        const avatar = new AvatarController(4, { ...input, body: from }, 0);
        avatar.frame(0, ENV);
        avatar.update({ ...input, body: to }, 16);
        validFrame(avatar.frame(16, ENV));
        for (let now = 32; now <= 2016; now += 16) validFrame(avatar.frame(now, ENV));
        const end = avatar.frame(2032, ENV);
        expect(end.body).toBe(expected);
        expect(end.body.match(/M/g)).toHaveLength(1);
        expect(end.body.match(/Z/g)).toHaveLength(1);
      }
    }
    // Pairs grow with the square of the body count, past the default 5 s.
  }, 30_000);

  test("an interrupted morph and a frozen shape update settle the new character", () => {
    const avatar = new AvatarController(4, input, 0);
    avatar.frame(0, ENV);
    avatar.update({ ...input, body: "star" }, 16);
    for (let now = 16; now <= 400; now += 16) avatar.frame(now, ENV);
    avatar.update({ ...input, body: "circle" }, 416);
    validFrame(avatar.frame(416, ENV));
    avatar.still(432, ENV);
    avatar.update(input, 448);
    const frozen = avatar.still(448, ENV);
    expect(frozen.body).toBe(new AvatarController(4, input, 0).still(0, ENV).body);
    expect(avatar.still(9000, ENV)).toBe(frozen);
  });
});
