import { seededRandom } from "../../config/generate.ts";
import { EYE_STYLES, WORLDS } from "../../config/presets.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { LUMEN_EDGE_GAP } from "./spacing.ts";
import { LumenMotion, type LumenFragment } from "./lumen.ts";
import { expect, test } from "bun:test";

type Point = LumenFragment["vertices"][number];
function hull(points: readonly Point[]) {
  const sorted = points.toSorted((a, b) => a.x - b.x || a.y - b.y);
  const half = (vertices: typeof sorted) => {
    const out: typeof sorted = [];
    for (const p of vertices) {
      while (out.length > 1) {
        const a = out.at(-2)!;
        const b = out.at(-1)!;
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

function pointEdge(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function edgeGap(a: readonly Point[], b: readonly Point[]) {
  let separated = false;
  for (const polygon of [a, b])
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i]!;
      const q = polygon[(i + 1) % polygon.length]!;
      const nx = p.y - q.y;
      const ny = q.x - p.x;
      const aa = a.map((v) => v.x * nx + v.y * ny);
      const bb = b.map((v) => v.x * nx + v.y * ny);
      if (Math.max(...aa) < Math.min(...bb) || Math.max(...bb) < Math.min(...aa)) separated = true;
    }
  if (!separated) return 0;
  let gap = Infinity;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) {
      const p = a[i]!;
      const q = a[(i + 1) % a.length]!;
      const r = b[j]!;
      const s = b[(j + 1) % b.length]!;
      gap = Math.min(
        gap,
        pointEdge(p, r, s),
        pointEdge(q, r, s),
        pointEdge(r, p, q),
        pointEdge(s, p, q),
      );
    }
  return gap;
}

function measuredGap(pieces: readonly LumenFragment[]) {
  const polygons = pieces.map((piece) => hull(piece.vertices));
  return Math.min(...polygons.map((polygon, i) => edgeGap(polygon, polygons[(i + 1) % 3]!)));
}

for (const cadence of [8, 16, 32, 160]) {
  test(`visible hex hulls have breathing room without stalling at ${cadence}ms cadence`, () => {
    let close = 0;
    let samples = 0;
    let minimum = Infinity;
    let maximumJump = 0;
    let minimumWindowTravel = Infinity;
    for (const seed of [1, 7, 19]) {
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
    }
    console.log({
      cadence,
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

test("adversarial plane destinations and static starts keep actual hulls separated", () => {
  for (const value of [0, 0.5, 0.999999])
    for (const live of [false, true]) {
      const motion = new LumenMotion(1, () => value);
      const first = motion.sample(0, "lively", live, true);
      if (!live) expect(measuredGap(first)).toBeGreaterThanOrEqual(LUMEN_EDGE_GAP);
      for (let now = 16; now <= 60000; now += 16) {
        const pieces = motion.sample(now, "lively", true, true);
        if (now >= 2080) expect(measuredGap(pieces)).toBeGreaterThanOrEqual(LUMEN_EDGE_GAP);
      }
    }
});

test("rendered eye/world/ambient configurations retain edge clearance under body transforms and requested formations", () => {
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
  let minimum = Infinity;
  let fixture = 0;
  for (const eyes of EYE_STYLES)
    for (const world of WORLDS)
      for (const ambient of ["lively", "subtle", "off"] as const) {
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
          expect(gap).toBeGreaterThanOrEqual(LUMEN_EDGE_GAP);
        }
      }
  console.log({ minimumRenderedGap: minimum });
});
