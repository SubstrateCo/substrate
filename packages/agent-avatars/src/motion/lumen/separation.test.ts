import { seededRandom } from "../../config/generate.ts";
import { EYE_STYLES, WORLDS } from "../../config/presets.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { Violations } from "../test-support.ts";
import { LumenMotion } from "./lumen.ts";
import { LUMEN_EDGE_GAP } from "./spacing.ts";
import { measuredGap } from "./test-support.ts";
import { expect, test } from "bun:test";

test.each([0, 0.5, 0.999999])(
  "adversarial plane destination %p and static starts keep actual hulls separated",
  (value) => {
    const violations = new Violations();
    for (const live of [false, true]) {
      const motion = new LumenMotion(1, () => value);
      const first = motion.sample(0, "lively", live, true);
      if (!live) {
        const gap = measuredGap(first);
        violations.check(gap >= LUMEN_EDGE_GAP, () => `${value} static start: gap ${gap}`);
      }
      for (let now = 16; now <= 60000; now += 16) {
        const pieces = motion.sample(now, "lively", true, true);
        if (now < 2080) continue;
        const gap = measuredGap(pieces);
        violations.check(gap >= LUMEN_EDGE_GAP, () => `${value}/${live} at ${now}ms: gap ${gap}`);
      }
    }
    expect(violations.list).toEqual([]);
  },
);

test.each(EYE_STYLES)(
  "rendered %s eye/world/ambient configurations retain edge clearance under body transforms and requested formations",
  (eyes) => {
    const input: ControllerInput = {
      body: "lumen",
      eyes: "round",
      world: "space",
      mood: "waiting",
      ambient: "lively",
      sleepAfter: 0,
      drowsyFor: 0,
      speaking: false,
      level: null,
    };
    const violations = new Violations();
    let minimum = Infinity;
    // Each of the 36 configurations keeps its own Lumen seed, numbered in eye style, world and
    // ambient order.
    const ambients = ["lively", "subtle", "off"] as const;
    let fixture = EYE_STYLES.indexOf(eyes) * WORLDS.length * ambients.length;
    for (const world of WORLDS)
      for (const ambient of ambients) {
        const avatar = new AvatarController(
          1,
          { ...input, eyes, world, ambient },
          0,
          seededRandom(++fixture),
        );
        for (let now = 0; now <= 60000; now += 160) {
          if (now > 0 && now % 16000 === 0) avatar.play("orbit", now);
          const frame = avatar.frame(now, { lastActivity: 0, look: null });
          if (now < 2080) continue;
          const [a, b, c, d, e, f] = frame.matrix;
          const projected = frame.fragments.map((piece) => ({
            ...piece,
            vertices: piece.vertices.map((p) => ({
              x: a * p.x + c * p.y + e,
              y: b * p.x + d * p.y + f,
            })),
          }));
          const gap = measuredGap(projected);
          minimum = Math.min(minimum, gap);
          violations.check(
            gap >= LUMEN_EDGE_GAP,
            () => `${eyes}/${world}/${ambient} at ${now}ms: gap ${gap}`,
          );
        }
      }
    console.log({ eyes, minimumRenderedGap: minimum });
    expect(violations.list).toEqual([]);
  },
);
