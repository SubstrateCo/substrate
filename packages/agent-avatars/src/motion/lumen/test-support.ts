import type { LumenFragment } from "./lumen.ts";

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

function projection(polygon: readonly Point[], nx: number, ny: number) {
  let min = Infinity;
  let max = -Infinity;
  for (const v of polygon) {
    const d = v.x * nx + v.y * ny;
    min = Math.min(min, d);
    max = Math.max(max, d);
  }
  return { min, max };
}

function separated(a: readonly Point[], b: readonly Point[]) {
  for (const polygon of [a, b])
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i]!;
      const q = polygon[(i + 1) % polygon.length]!;
      const nx = p.y - q.y;
      const ny = q.x - p.x;
      const aa = projection(a, nx, ny);
      const bb = projection(b, nx, ny);
      if (aa.max < bb.min || bb.max < aa.min) return true;
    }
  return false;
}

function edgeGap(a: readonly Point[], b: readonly Point[]) {
  if (!separated(a, b)) return 0;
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

/** The smallest edge gap between the convex hulls of neighbouring pieces; 0 when two overlap. */
export function measuredGap(pieces: readonly LumenFragment[]) {
  const polygons = pieces.map((piece) => hull(piece.vertices));
  return Math.min(...polygons.map((polygon, i) => edgeGap(polygon, polygons[(i + 1) % 3]!)));
}
