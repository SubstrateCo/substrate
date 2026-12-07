import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS, type Frame } from "../frame/frame.ts";
import { circle } from "./circle.ts";
import { describeCharacterContract } from "./contract.ts";
import { expect, test } from "bun:test";

describeCharacterContract("circle");

const INPUT: ControllerInput = {
  mood: "dizzy",
  body: "circle",
  eyes: "round",
  world: "floor",
  ambient: "lively",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
const placement = (frame: Frame) => {
  const [, x, degrees] = /translate\(([-\d.]+) [-\d.]+\) rotate\(([-\d.]+)\)/.exec(
    frame.transform,
  )!;
  return { x: Number(x), roll: (Number(degrees) * Math.PI) / 180 };
};

test("every motion of its own that turns the ball also rolls it the arc it turns", () => {
  for (const [name, spec] of Object.entries(circle.motions ?? {})) {
    let turned = 0;
    for (let i = 0; i <= 200; i++) {
      const delta = spec.delta(i / 200, { x: 0.5, y: -0.5 });
      // spinDizzy opens with the shared spin on the spot, which turns only the face.
      if (name === "spinDizzy" && i / 200 < 0.95 / 2.2) continue;
      const roll = delta.roll ?? 0;
      turned = Math.max(turned, Math.abs(roll));
      expect(Math.abs((delta.x ?? 0) - BODY_RADIUS * roll), `${name} at ${i / 200}`).toBeLessThan(
        1e-9,
      );
    }
    if (name !== "slump") expect(turned, name).toBeGreaterThan(0.15);
  }
});

test("a lively sway stays a roll on screen while the springs carry it", () => {
  // Happy is left out: its ambient wink keeps the shared head tilt.
  for (const mood of ["dizzy", "love"] as const) {
    const avatar = new AvatarController(5, { ...INPUT, mood }, 0);
    let travel = 0;
    for (let now = 0; now <= 6000; now += 16) {
      const { x, roll } = placement(avatar.frame(now, ENV));
      travel = Math.max(travel, Math.abs(x));
      // Within the rounding of the drawn transform.
      expect(Math.abs(x - BODY_RADIUS * roll), `${mood} at ${now}`).toBeLessThan(0.05);
    }
    expect(travel, mood).toBeGreaterThan(2);
  }
});
