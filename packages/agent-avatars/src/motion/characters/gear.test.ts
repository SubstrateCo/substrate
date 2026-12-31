import type { Mood } from "../../config/presets.ts";
import { bodyRadii } from "../../geometry/bodies.ts";
import { AvatarController } from "../controller.ts";
import { INPUT } from "../test-support.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { gear, TICK_SECONDS } from "./gear.ts";
import { describe, expect, spyOn, test } from "bun:test";

describeCharacterContract("gear");

const REST = bodyRadii("gear", 0);
const outline = (clock: number, flex = 0) => gear.outline!(REST, { clock, flex });
const offRest = (radii: readonly number[]) =>
  Math.max(...radii.map((r, i) => Math.abs(r - (REST[i] ?? 0))));

/** Distinct body outlines the controller draws over a few seconds in a mood. */
function outlinesIn(mood: Mood): number {
  const avatar = new AvatarController(
    3,
    {
      ...INPUT,
      body: "gear",
      mood,
      // Off would stop every body's clock; subtle keeps it and adds no gestures here.
      ambient: "subtle",
    },
    0,
  );
  const drawn = new Set<string>();
  for (let now = 0; now <= 6000; now += 16)
    drawn.add(avatar.frame(now, { lastActivity: now, look: null }).body);
  return drawn.size;
}

describe("gear character", () => {
  test("the gear turns one whole tooth per tick, so each tick ends on the rest outline", () => {
    for (let tick = 1; tick <= 9; tick++) {
      expect(offRest(outline(tick * TICK_SECONDS))).toBeLessThan(1e-9);
      // Mid-tick the teeth have left their rest places.
      expect(offRest(outline((tick - 0.5) * TICK_SECONDS))).toBeGreaterThan(0.1);
    }
    // Backwards ticks, as when confused, land on the rest outline too.
    expect(offRest(outline(-2 * TICK_SECONDS))).toBeLessThan(1e-9);
  });

  test("the gear stops when asleep and runs when it works", () => {
    expect(outlinesIn("asleep")).toBe(1);
    expect(outlinesIn("working")).toBeGreaterThan(100);
  });

  test("a spin turns the face in eight ratchet clicks that each pause", () => {
    const spin = gear.motions!.spin!;
    const yaw = (p: number) => spin.delta(p, { x: 0, y: 0 }).yaw ?? 0;
    let pauses = 0;
    let moving = false;
    for (let i = 1; i <= 800; i++) {
      const speed = Math.abs(yaw(i / 800) - yaw((i - 1) / 800));
      if (moving && speed < 1e-4) pauses++;
      moving = speed >= 1e-4;
    }
    // Seven pauses between eight clicks, then the last click comes to rest.
    expect(pauses).toBe(8);
    expect(yaw(1)).toBeCloseTo(Math.PI * 2, 6);
  });

  test("the metal barely gives: its motions squash far less than the shared ones", () => {
    for (const [name, spec] of Object.entries(gear.motions!)) {
      let most = 0;
      for (let i = 0; i <= 400; i++) {
        const delta = spec.delta(i / 400, { x: 0.5, y: -0.5 });
        most = Math.max(most, Math.abs(delta.squashX ?? 0), Math.abs(delta.squashY ?? 0));
      }
      expect(`${name} ${most <= 0.06}`).toBe(`${name} true`);
    }
  });

  test("a jump lands with a hard stop, not an eased one", () => {
    const hop = (p: number) => gear.motions!.jump!.delta(p, { x: 0, y: 0 }).hop ?? 0;
    const fall = (hop(0.615) - hop(0.619)) / 0.004;
    const rise = (hop(0.125) - hop(0.121)) / 0.004;
    // It falls as fast as it rose and meets the floor at full speed.
    expect(fall).toBeGreaterThan(0.9 * rise);
    expect(hop(0.619)).toBeLessThan(0.5);
  });

  test("turning gear outlines evaluate tooth phase trig once per frame instead of per sample", () => {
    outline(0.5, 0.2);
    const sin = spyOn(Math, "sin");
    const cos = spyOn(Math, "cos");
    try {
      const radii = outline(1.5, 0.5);
      expect(offRest(radii)).toBeGreaterThan(0.05);
      expect(sin.mock.calls.length + cos.mock.calls.length).toBeLessThanOrEqual(4);
    } finally {
      sin.mockRestore();
      cos.mockRestore();
    }
  });
});
