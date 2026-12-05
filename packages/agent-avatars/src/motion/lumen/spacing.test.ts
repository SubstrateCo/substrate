import { seededRandom } from "../../config/generate.ts";
import { LumenMotion } from "./lumen.ts";
import { LUMEN_EDGE_GAP } from "./spacing.ts";
import { measuredGap } from "./test-support.ts";
import { expect, test } from "bun:test";

for (const cadence of [8, 16, 32, 160]) {
  // One test per seed: each bound below held for the minimum or maximum over the three seeds.
  for (const seed of [1, 7, 19]) {
    test(`visible hex hulls have breathing room without stalling at ${cadence}ms cadence, seed ${seed}`, () => {
      let close = 0;
      let samples = 0;
      let minimum = Infinity;
      let maximumJump = 0;
      let minimumWindowTravel = Infinity;
      const motion = new LumenMotion(seed, seededRandom(seed));
      let previous = motion.sample(0, "lively", true, true);
      const travel = [0, 0, 0];
      let windowTime = 0;
      let windowTravel = [0, 0, 0];
      for (let now = cadence; now <= 60000; now += cadence) {
        const pieces = motion.sample(now, "lively", true, true);
        if (now >= 2080) {
          const gap = measuredGap(pieces);
          minimum = Math.min(minimum, gap);
          if (gap < 2.5) close++;
          samples++;
          windowTime += cadence;
          for (const piece of pieces) {
            const before = previous.find((p) => p.id === piece.id)!;
            const distance = Math.hypot(
              piece.center.x - before.center.x,
              piece.center.y - before.center.y,
            );
            travel[piece.id]! += distance;
            windowTravel[piece.id]! += distance;
            for (let i = 0; i < piece.vertices.length; i++) {
              maximumJump = Math.max(
                maximumJump,
                Math.hypot(
                  piece.vertices[i]!.x - before.vertices[i]!.x,
                  piece.vertices[i]!.y - before.vertices[i]!.y,
                ),
              );
            }
          }
          if (windowTime >= 3000) {
            minimumWindowTravel = Math.min(minimumWindowTravel, ...windowTravel);
            windowTime = 0;
            windowTravel = [0, 0, 0];
          }
        }
        previous = pieces;
      }
      for (const distance of travel) expect(distance).toBeGreaterThan(100);
      console.log({
        cadence,
        seed,
        minimum,
        closeFraction: close / samples,
        maximumJump,
        minimumWindowTravel,
      });
      expect(minimum).toBeGreaterThanOrEqual(LUMEN_EDGE_GAP);
      expect(maximumJump / (cadence / 1000)).toBeLessThan(120);
      expect(minimumWindowTravel).toBeGreaterThan(1);
    });
  }
}
