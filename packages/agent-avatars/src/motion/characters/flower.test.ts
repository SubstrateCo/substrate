import type { Mood } from "../../config/presets.ts";
import { bodyGeometry, bodyRadii } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { ENV, INPUT, pathExtent } from "../test-support.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { flower } from "./flower.ts";
import { describe, expect, spyOn, test } from "bun:test";

describeCharacterContract("flower");

const REST = bodyRadii("flower", 0);
const CORE = bodyGeometry("flower").faceRadius!;
const outline = (clock: number, flex: number) => flower.outline!(REST, { clock, flex });
const tips = (radii: readonly number[]) => Math.max(...radii);
const petals = (radii: readonly number[]) =>
  radii.filter((r, i) => r > radii.at(i - 1)! && r >= radii[(i + 1) % radii.length]!).length;

const input: ControllerInput = {
  ...INPUT,
  body: "flower",
  mood: "waiting",
  // The body's clock stops when ambient is off.
  ambient: "subtle",
};

/** The body path of each frame from `from` to `to` ms in a mood, with an optional motion at `from`. */
function bodies(mood: Mood, from: number, to: number, gesture?: "spin") {
  const avatar = new AvatarController(3, { ...input, mood }, 0);
  const out: string[] = [];
  for (let now = 0; now <= to; now += 16) {
    if (gesture && now === from) avatar.play(gesture, now);
    const frame = avatar.frame(now, { ...ENV, lastActivity: now });
    if (now >= from) out.push(frame.body);
  }
  return out;
}

describe("flower character", () => {
  test("the breeze and the pinwheel never break the ring of eight petals", () => {
    for (const flex of [-1, 0, 1])
      for (let clock = 0; clock < 30; clock += 0.37) expect(petals(outline(clock, flex))).toBe(8);
  });

  test("the petals bloom with flex and draw in towards the face, which stays the same size", () => {
    for (let clock = 0; clock < 10; clock += 0.5) {
      const open = outline(clock, 1);
      const closed = outline(clock, -1);
      expect(tips(open) - tips(REST)).toBeGreaterThan(0.08);
      expect(tips(REST) - tips(closed)).toBeGreaterThan(0.1);
      // Only the petals move: the valleys between them stay at the edge of the face core.
      expect(Math.min(...open) - CORE).toBeLessThan(0.05);
      expect(Math.min(...closed) - CORE).toBeLessThan(0.05);
    }
  });

  test("asleep it closes for the night and holds still; happy it opens wide", () => {
    const asleep = bodies("asleep", 3000, 6000);
    expect(new Set(asleep).size).toBe(1);
    const awake = Math.max(...bodies("waiting", 3000, 6000).map(pathExtent));
    const happy = Math.max(...bodies("happy", 3000, 6000).map(pathExtent));
    expect(awake - pathExtent(asleep[0]!)).toBeGreaterThan(3);
    expect(happy - awake).toBeGreaterThan(1.5);
  });

  test("a spin flings the petals out and lets them settle back after the turn", () => {
    const resting = Math.max(...bodies("waiting", 3008, 4608).map(pathExtent));
    const spin = bodies("waiting", 3008, 4608, "spin").map(pathExtent);
    expect(Math.max(...spin.slice(0, 70)) - resting).toBeGreaterThan(2.5);
    // Half a second after the turn ends the petals are back where they would have been.
    expect(Math.abs(spin.at(-1)! - pathExtent(bodies("waiting", 4608, 4608)[0]!))).toBeLessThan(
      0.3,
    );
  });

  test("moving flower outlines evaluate gust trig once per frame instead of per sample", () => {
    outline(0.5, 0.2);
    const sin = spyOn(Math, "sin");
    const cos = spyOn(Math, "cos");
    try {
      const radii = outline(1.5, 0.5);
      expect(petals(radii)).toBe(8);
      expect(sin.mock.calls.length + cos.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      sin.mockRestore();
      cos.mockRestore();
    }
  });
});
