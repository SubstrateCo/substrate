import { seededRandom } from "../../config/generate.ts";
import { MOODS, WORLDS } from "../../config/presets.ts";
import { pickAmbient } from "./choreography.ts";
import { describe, expect, test } from "bun:test";

describe("pickAmbient", () => {
  test("autonomous animations never choose the removed Orbit gesture", () => {
    for (const mood of MOODS) {
      for (const world of WORLDS) {
        for (let step = 0; step < 100; step++) {
          const pick = pickAmbient(mood, world, "lively", () => step / 100);
          expect(pick && "motion" in pick ? pick.motion : null).not.toBe("orbit");
        }
      }
    }
  });
  test("subtle keeps the small actions and never picks a spin or a flight", () => {
    const random = seededRandom(7);
    const picks = MOODS.flatMap((mood) =>
      WORLDS.flatMap((world) =>
        Array.from({ length: 50 }, () => pickAmbient(mood, world, "subtle", random)),
      ),
    ).filter((pick) => pick !== null);
    expect(picks.length).toBeGreaterThan(0);
    const large = ["spin", "spinBounce", "swoop", "orbit", "flip"];
    expect(picks.filter((pick) => "motion" in pick && large.includes(pick.motion))).toEqual([]);
  });

  test("off never picks anything", () => {
    const random = seededRandom(7);
    for (const mood of MOODS) {
      expect(pickAmbient(mood, "space", "off", random)).toBeNull();
    }
  });
});
