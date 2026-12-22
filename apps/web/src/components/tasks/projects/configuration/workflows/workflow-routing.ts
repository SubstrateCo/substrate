import type { Lifecycle } from "@substrate/contracts/objects/variants";

import { arrangeWorkflowGraph } from "./workflow-arrangement";
import type { XYPosition } from "@xyflow/react";

type WorkflowPositions = ReturnType<typeof arrangeWorkflowGraph>;

export function arrangeWorkflow(lifecycle: Lifecycle): WorkflowPositions {
  return arrangeWorkflowGraph(lifecycle);
}

type Obstacle = XYPosition & { id: string; width: number; height: number };
type Rectangle = { left: number; right: number; top: number; bottom: number };

function blocks(a: XYPosition, b: XYPosition, box: Rectangle) {
  return a.y === b.y
    ? a.y > box.top &&
        a.y < box.bottom &&
        Math.max(a.x, b.x) > box.left &&
        Math.min(a.x, b.x) < box.right
    : a.x > box.left &&
        a.x < box.right &&
        Math.max(a.y, b.y) > box.top &&
        Math.min(a.y, b.y) < box.bottom;
}

// A rectilinear visibility grid includes every obstacle boundary. Direction is
// part of the search state so a shorter zigzag does not beat a legible route.
function findRoute(
  start: XYPosition,
  end: XYPosition,
  boxes: Rectangle[],
  lane?: number,
): XYPosition[] | null {
  const xs = [...new Set([start.x, end.x, ...boxes.flatMap((box) => [box.left, box.right])])].sort(
    (a, b) => a - b,
  );
  const ys = [
    ...new Set([
      start.y,
      end.y,
      ...(lane === undefined ? [] : [lane]),
      ...boxes.flatMap((box) => [box.top, box.bottom]),
    ]),
  ].sort((a, b) => a - b);
  const points = ys.flatMap((y) => xs.map((x) => ({ x, y })));
  const available = points.map(
    (point) =>
      !boxes.some(
        (box) =>
          point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom,
      ),
  );
  const startIndex = points.findIndex((point) => point.x === start.x && point.y === start.y);
  const endIndex = points.findIndex((point) => point.x === end.x && point.y === end.y);
  const distances = new Map<number, number>([[startIndex * 2, 0]]);
  const previous = new Map<number, number>();
  const queue = new Set([startIndex * 2]);
  while (queue.size) {
    let current = -1;
    let distance = Infinity;
    for (const candidate of queue) {
      const cost = distances.get(candidate)!;
      if (cost < distance) {
        current = candidate;
        distance = cost;
      }
    }
    queue.delete(current);
    const index = Math.floor(current / 2);
    const point = points[index]!;
    if (index === endIndex) {
      const result: XYPosition[] = [];
      let cursor: number | undefined = current;
      while (cursor !== undefined) {
        result.push(points[Math.floor(cursor / 2)]!);
        cursor = previous.get(cursor);
      }
      return result.reverse();
    }
    const column = index % xs.length;
    const row = Math.floor(index / xs.length);
    const neighbors = [
      ...(column > 0 ? [index - 1] : []),
      ...(column < xs.length - 1 ? [index + 1] : []),
      ...(row > 0 ? [index - xs.length] : []),
      ...(row < ys.length - 1 ? [index + xs.length] : []),
    ];
    for (const next of neighbors) {
      const target = points[next]!;
      if (!available[next] || boxes.some((box) => blocks(point, target, box))) continue;
      const direction = point.y === target.y ? 0 : 1;
      const state = next * 2 + direction;
      const cost =
        distance +
        Math.abs(point.x - target.x) +
        Math.abs(point.y - target.y) +
        (direction === current % 2 ? 0 : 32);
      if (cost >= (distances.get(state) ?? Infinity)) continue;
      distances.set(state, cost);
      previous.set(state, current);
      queue.add(state);
    }
  }
  return null;
}

function simplify(points: XYPosition[]) {
  const result: XYPosition[] = [];
  for (const point of points) {
    if (result.at(-1)?.x === point.x && result.at(-1)?.y === point.y) continue;
    while (result.length > 1) {
      const a = result.at(-2)!;
      const b = result.at(-1)!;
      if (!((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y))) break;
      result.pop();
    }
    result.push(point);
  }
  return result;
}

function renderRoute(points: XYPosition[], cornerRadius = 8) {
  const first = points[0]!;
  let path = `M ${first.x} ${first.y}`;
  let label = first;
  let labelScore = -Infinity;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    // Prefer a horizontal run with room for the requirement badge.
    const score = length + (a.y === b.y && length >= 112 ? 10000 : 0);
    if (score > labelScore) {
      label = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      labelScore = score;
    }
    if (index === points.length - 1) {
      path += ` L ${b.x} ${b.y}`;
      continue;
    }
    const next = points[index + 1]!;
    const radius = Math.min(
      cornerRadius,
      length / 2,
      (Math.abs(next.x - b.x) + Math.abs(next.y - b.y)) / 2,
    );
    const before = {
      x: b.x + Math.sign(a.x - b.x) * radius,
      y: b.y + Math.sign(a.y - b.y) * radius,
    };
    const after = {
      x: b.x + Math.sign(next.x - b.x) * radius,
      y: b.y + Math.sign(next.y - b.y) * radius,
    };
    path += ` L ${before.x} ${before.y} Q ${b.x} ${b.y} ${after.x} ${after.y}`;
  }
  return { path, label };
}

export function routeWorkflowEdge({
  source,
  target,
  obstacles,
  sourceId,
  targetId,
}: {
  source: XYPosition;
  target: XYPosition;
  obstacles: Obstacle[];
  sourceId: string;
  targetId: string;
}): { path: string; label: XYPosition } {
  const ids = [...new Set([...obstacles.map((box) => box.id), sourceId, targetId])].sort();
  const laneIndex = ids.indexOf(sourceId) * ids.length + ids.indexOf(targetId);
  for (const clearance of [24, 8, 0]) {
    const boxes = obstacles.map((box) => ({
      left: box.x - clearance,
      right: box.x + box.width + clearance,
      top: box.y - clearance,
      bottom: box.y + box.height + clearance,
    }));
    const sourceGap = Math.min(
      clearance + 8,
      ...boxes
        .filter((box) => box.left > source.x && source.y > box.top && source.y < box.bottom)
        .map((box) => (box.left - source.x) / 2),
    );
    const targetGap = Math.min(
      clearance + 8,
      ...boxes
        .filter((box) => box.right < target.x && target.y > box.top && target.y < box.bottom)
        .map((box) => (target.x - box.right) / 2),
    );
    const start = { x: source.x + sourceGap, y: source.y };
    const end = { x: target.x - targetGap, y: target.y };
    if (boxes.some((box, index) => obstacles[index]!.id !== sourceId && blocks(source, start, box)))
      continue;
    if (boxes.some((box, index) => obstacles[index]!.id !== targetId && blocks(end, target, box)))
      continue;
    let middle: XYPosition[] | null;
    if (target.x <= source.x) {
      const lane =
        Math.min(source.y, target.y, ...boxes.map((box) => box.top)) - 32 - laneIndex * 12;
      const first = findRoute(start, { x: start.x, y: lane }, boxes, lane);
      const last = findRoute({ x: end.x, y: lane }, end, boxes, lane);
      middle = first && last ? [...first, ...last] : null;
    } else {
      middle = findRoute(start, end, boxes);
    }
    if (middle) return renderRoute(simplify([source, ...middle, target]), Math.min(8, clearance));
  }
  // Overlapping cards can cover a port completely; no obstacle-free path exists.
  return renderRoute(
    simplify([
      source,
      { x: source.x + 32, y: source.y },
      { x: source.x + 32, y: target.y - 48 },
      { x: target.x - 32, y: target.y - 48 },
      { x: target.x - 32, y: target.y },
      target,
    ]),
  );
}
