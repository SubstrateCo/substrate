import { BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { bodyDetails } from "../geometry/details.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import type { Frame } from "./frame/frame.ts";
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
  expect(frame.matrix.every(Number.isFinite)).toBe(true);
  expect(Number.isFinite(frame.detailOpacity)).toBe(true);
  for (const eye of frame.eyes) {
    expect(finitePath(eye.d)).toBe(true);
  }
  for (const detail of frame.details) expect(finitePath(detail.d)).toBe(true);
};

describe("character bodies", () => {
  test("Lumen has a small face-bearing core and three disconnected pieces", () => {
    const frame = new AvatarController(4, { ...INPUT, body: "lumen" }, 0).still(0, ENV);
    expect(frame.body.match(/M/g)).toHaveLength(1);
    expect(frame.body.match(/Z/g)).toHaveLength(1);
    expect(frame.fragments).toHaveLength(3);
    expect(frame.details).toEqual([]);
    for (const eye of frame.eyes) {
      expect(finitePath(eye.d)).toBe(true);
      expect(eye.opacity).toBe(1);
    }
  });

  test("Lumen pieces clear on shape changes and freeze with their core", () => {
    const input = { ...INPUT, body: "lumen" } as const;
    const avatar = new AvatarController(4, input, 0);
    avatar.frame(0, ENV);
    avatar.play("nod", 16);
    const moving = avatar.frame(216, ENV);
    expect(moving.fragments).toHaveLength(3);
    const frozen = avatar.still(232, ENV);
    expect(avatar.still(60000, ENV)).toBe(frozen);
    avatar.update(INPUT, 60016);
    const prism = avatar.still(60016, ENV);
    expect(prism.body.match(/M/g)).toHaveLength(1);
    expect(prism.details).toEqual(bodyDetails("prism"));
    expect(prism.fragments).toEqual([]);
    avatar.update(input, 60032);
    const lumen = avatar.still(60032, ENV);
    expect(lumen.body).toBe(moving.body);
    expect(lumen.fragments).toHaveLength(3);
    expect(lumen.details).toEqual([]);
    validFrame(lumen);
  });

  test("all eight bodies render selected eyes in both worlds", () => {
    for (const body of BODIES) {
      for (const eyes of EYE_STYLES) {
        for (const world of WORLDS) {
          const frame = new AvatarController(4, { ...INPUT, body, eyes, world }, 0).still(0, ENV);
          validFrame(frame);
          expect(frame.eyes.every((eye) => eye.opacity === 1)).toBe(true);
          expect(frame.details).toEqual(bodyDetails(body));
          expect(frame.shadow.opacity === 0).toBe(world === "space");
        }
      }
    }
  });

  test("every body pair morphs without stale detail paths", () => {
    for (const from of BODIES) {
      for (const to of BODIES) {
        const avatar = new AvatarController(4, { ...INPUT, body: from }, 0);
        avatar.frame(0, ENV);
        avatar.update({ ...INPUT, body: to }, 16);
        const start = avatar.frame(16, ENV);
        expect(start.details).toEqual(bodyDetails(to));
        if (from !== to) expect(start.detailOpacity).toBe(0);
        for (let now = 32; now <= 2016; now += 16) validFrame(avatar.frame(now, ENV));
        const end = avatar.frame(2032, ENV);
        expect(end.body.match(/M/g)).toHaveLength(1);
        expect(end.fragments).toHaveLength(to === "lumen" ? 3 : 0);
        expect(end.details).toEqual(bodyDetails(to));
        expect(end.detailOpacity).toBe(1);
      }
    }
    // Pairs grow with the square of the body count, past the default 5 s.
  }, 30_000);

  test("details hide on the back of a turn and return at the front", () => {
    for (const body of ["prism", "lumen"] as const) {
      const avatar = new AvatarController(4, { ...INPUT, body }, 0);
      avatar.frame(0, ENV);
      avatar.play("spin", 16);
      expect(avatar.frame(656, ENV).detailOpacity).toBe(0);
      expect(avatar.frame(2016, ENV).detailOpacity).toBe(1);
    }
  });

  test("an interrupted morph clears details and a frozen shape update settles the new character", () => {
    const avatar = new AvatarController(4, INPUT, 0);
    avatar.frame(0, ENV);
    avatar.update({ ...INPUT, body: "lumen" }, 16);
    for (let now = 16; now <= 400; now += 16) avatar.frame(now, ENV);
    avatar.update({ ...INPUT, body: "circle" }, 416);
    expect(avatar.frame(416, ENV).details).toEqual([]);
    avatar.still(432, ENV);
    avatar.update(INPUT, 448);
    const frozen = avatar.still(448, ENV);
    expect(frozen.details).toEqual(bodyDetails("prism"));
    expect(frozen.detailOpacity).toBe(1);
    expect(avatar.still(9000, ENV)).toBe(frozen);
  });
});
