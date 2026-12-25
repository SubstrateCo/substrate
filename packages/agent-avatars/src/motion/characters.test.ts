import { AVAILABLE_BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import type { Frame } from "./frame/frame.ts";
import { frameMatrix } from "./test-support.ts";
import { describe, expect, test } from "bun:test";

const INPUT: ControllerInput = {
  body: "prism",
  eyes: "tall",
  world: "space",
  mood: "waiting",
  ambient: "off",
  sleepAfter: 0,
  drowsyFor: 500,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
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
      for (const eyes of EYE_STYLES) {
        for (const world of WORLDS) {
          const frame = new AvatarController(4, { ...INPUT, body, eyes, world }, 0).still(0, ENV);
          validFrame(frame);
          expect(frame.eyes.every((eye) => eye.opacity === 1)).toBe(true);
        }
      }
    }
  });

  test("every body pair morphs to a single finite closed outline", () => {
    for (const from of AVAILABLE_BODIES) {
      for (const to of AVAILABLE_BODIES) {
        const avatar = new AvatarController(4, { ...INPUT, body: from }, 0);
        avatar.frame(0, ENV);
        avatar.update({ ...INPUT, body: to }, 16);
        validFrame(avatar.frame(16, ENV));
        for (let now = 32; now <= 2016; now += 16) validFrame(avatar.frame(now, ENV));
        const end = avatar.frame(2032, ENV);
        expect(end.body.match(/M/g)).toHaveLength(1);
        expect(end.body.match(/Z/g)).toHaveLength(1);
      }
    }
    // Pairs grow with the square of the body count, past the default 5 s.
  }, 30_000);

  test("an interrupted morph and a frozen shape update settle the new character", () => {
    const avatar = new AvatarController(4, INPUT, 0);
    avatar.frame(0, ENV);
    avatar.update({ ...INPUT, body: "star" }, 16);
    for (let now = 16; now <= 400; now += 16) avatar.frame(now, ENV);
    avatar.update({ ...INPUT, body: "circle" }, 416);
    validFrame(avatar.frame(416, ENV));
    avatar.still(432, ENV);
    avatar.update(INPUT, 448);
    const frozen = avatar.still(448, ENV);
    expect(frozen.body).toBe(new AvatarController(4, INPUT, 0).still(0, ENV).body);
    expect(avatar.still(9000, ENV)).toBe(frozen);
  });
});
