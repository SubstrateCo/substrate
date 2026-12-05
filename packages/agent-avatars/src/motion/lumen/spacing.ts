import type { MotionParams } from "../gestures/gestures.ts";
interface ProjectedTile {
  center: MotionParams;
  vertices: readonly MotionParams[];
}

export const LUMEN_EDGE_GAP = 2.5;
const TAU = Math.PI * 2;
const GUARD = (75 * Math.PI) / 180;
const RAMP = (30 * Math.PI) / 180;
const MAX_AZIMUTH_RATE = 1;
const ease = (value: number) => {
  const p = Math.max(0, Math.min(1, value));
  return p * p * p * (10 - 15 * p + 6 * p * p);
};

function projectedEdgeGap(a: ProjectedTile, b: ProjectedTile) {
  const dx = b.center.x - a.center.x;
  const dy = b.center.y - a.center.y;
  const distance = Math.max(0.001, Math.hypot(dx, dy));
  const nx = dx / distance;
  const ny = dy / distance;
  // Runs for every tile pair of every 16 ms travel step: loops, not spread arrays.
  let nearest = Infinity;
  for (const p of b.vertices) nearest = Math.min(nearest, p.x * nx + p.y * ny);
  let farthest = -Infinity;
  for (const p of a.vertices) farthest = Math.max(farthest, p.x * nx + p.y * ny);
  return nearest - farthest;
}

export function separatedTravel(
  tiles: readonly ProjectedTile[],
  angles: readonly number[],
  desired: readonly number[],
  dt: number,
): number[] {
  return tiles.map((tile, id) => {
    const next = (id + 1) % 3;
    const gap = (((angles[next]! - angles[id]!) % TAU) + TAU) % TAU;
    const predicted = gap + ((desired[next]! - desired[id]!) * 0.65) / dt;
    // Yield before catching the next visible hull. The angular guard is a
    // conservative backup while a tile's projected width changes with depth.
    const angular = ease((Math.min(gap, predicted) - GUARD) / RAMP);
    const edges = ease((projectedEdgeGap(tile, tiles[next]!) - LUMEN_EDGE_GAP) / 6);
    return Math.min(desired[id]!, dt * MAX_AZIMUTH_RATE) * Math.min(angular, edges);
  });
}
