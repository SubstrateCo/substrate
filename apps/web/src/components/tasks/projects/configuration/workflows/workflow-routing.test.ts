import type { Lifecycle } from "@substrate/contracts/objects/variants";

import { arrangeWorkflowGraph } from "./workflow-arrangement";
import { routeWorkflowEdge } from "./workflow-routing";
import { expect, test } from "bun:test";

type Point = Parameters<typeof routeWorkflowEdge>[0]["source"];
type Obstacle = Point & { id: string; width: number; height: number };

function samplePath(path: string) {
  const commands = path.match(/[MLQ][^MLQ]*/g)!;
  const points: Point[] = [];
  for (const command of commands) {
    const values = command.slice(1).trim().split(/\s+/).map(Number);
    const end = { x: values.at(-2)!, y: values.at(-1)! };
    const start = points.at(-1);
    if (start) {
      const steps = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y)) + 16;
      for (let index = 1; index < steps; index++) {
        const t = index / steps;
        points.push(
          command[0] === "Q"
            ? {
                x: (1 - t) ** 2 * start.x + 2 * (1 - t) * t * values[0]! + t ** 2 * end.x,
                y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * values[1]! + t ** 2 * end.y,
              }
            : { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t },
        );
      }
    }
    points.push(end);
  }
  return points;
}

function assertClear(path: string, obstacles: Obstacle[]) {
  const points = samplePath(path);
  for (const box of obstacles) {
    expect(
      points.some(
        (point) =>
          point.x > box.x + 0.01 &&
          point.x < box.x + box.width - 0.01 &&
          point.y > box.y + 0.01 &&
          point.y < box.y + box.height - 0.01,
      ),
    ).toBe(false);
  }
  expect(points[1]!.x).toBeGreaterThan(points[0]!.x);
  expect(points.at(-1)!.x).toBeGreaterThan(points.at(-2)!.x);
}

const cards: Obstacle[] = [
  { id: "todo", x: 0, y: 0, width: 224, height: 88 },
  { id: "doing", x: 352, y: 0, width: 224, height: 112 },
  { id: "review", x: 704, y: 0, width: 224, height: 88 },
  { id: "done", x: 1056, y: 0, width: 224, height: 88 },
];

function route(sourceId: string, targetId: string, obstacles = cards) {
  const source = obstacles.find((box) => box.id === sourceId)!;
  const target = obstacles.find((box) => box.id === targetId)!;
  return routeWorkflowEdge({
    source: { x: source.x + source.width, y: source.y + source.height / 2 },
    target: { x: target.x, y: target.y + target.height / 2 },
    sourceId,
    targetId,
    obstacles,
  });
}

test("workflow routing: a long transition clears intermediate cards and places its badge in the routing corridor", () => {
  const result = route("todo", "done");
  assertClear(result.path, cards);
  expect(result.path).toContain("Q");
  for (const box of cards) {
    expect(
      result.label.x + 48 > box.x &&
        result.label.x - 48 < box.x + box.width &&
        result.label.y + 12 > box.y &&
        result.label.y - 12 < box.y + box.height,
    ).toBe(false);
  }
});

test("workflow routing: return edges leave the right port, enter the left port, and use distinct lanes above all cards", () => {
  const first = route("review", "todo");
  const second = route("done", "todo");
  assertClear(first.path, cards);
  assertClear(second.path, cards);
  const firstTop = Math.min(...samplePath(first.path).map((point) => point.y));
  const secondTop = Math.min(...samplePath(second.path).map((point) => point.y));
  expect(firstTop).toBeLessThan(-24);
  expect(secondTop).toBeLessThan(-24);
  expect(firstTop).not.toBe(secondTop);
});

test("workflow routing: moving an unrelated measured card into a direct edge reroutes immediately", () => {
  const base = [cards[0]!, { ...cards[3]!, x: 704 }, { ...cards[1]!, y: 208 }];
  const before = route("todo", "done", base);
  const moved = base.map((box) => (box.id === "doing" ? { ...box, y: -30, height: 180 } : box));
  const after = route("todo", "done", moved);
  expect(after.path).not.toBe(before.path);
  assertClear(after.path, moved);
  expect(Math.min(...samplePath(after.path).map((point) => point.y))).toBeLessThan(-30);
});

test("workflow routing: staggered, tall measured cards do not trap an edge behind a fixed-height approximation", () => {
  const obstacles = [
    cards[0]!,
    { ...cards[1]!, y: -120, height: 360 },
    { ...cards[2]!, y: 160 },
    { ...cards[3]!, y: 280 },
  ];
  assertClear(route("todo", "done", obstacles).path, obstacles);
  assertClear(route("done", "todo", obstacles).path, obstacles);
});

test("workflow routing: a narrow but usable gap retains an obstacle-free route", () => {
  const obstacles = [
    cards[0]!,
    { ...cards[3]!, x: 260 },
    { id: "above", x: 228, y: -150, width: 28, height: 160 },
    { id: "below", x: 228, y: 78, width: 28, height: 160 },
  ];
  assertClear(route("todo", "done", obstacles).path, obstacles);
  const adjacent = [cards[0]!, { ...cards[3]!, x: 228 }];
  assertClear(route("todo", "done", adjacent).path, adjacent);
});

function workflow(edges: [string, string][]): Lifecycle {
  return {
    id: "workflow",
    name: "Delivery",
    initialStateId: "a",
    states: ["a", "b", "c", "d", "e"].map((id) => ({
      id,
      name: id,
      category: "in_progress",
      requiredFieldIds: ["estimate"],
    })),
    transitions: edges.map(([from, to]) => ({ from, to })),
  };
}

function assertSeparated(positions: Record<string, Point>) {
  const points = Object.values(positions);
  for (let index = 0; index < points.length; index++) {
    for (const other of points.slice(index + 1)) {
      const point = points[index]!;
      expect(
        Math.abs(point.x - other.x) >= 224 + 48 || Math.abs(point.y - other.y) >= 160 + 48,
      ).toBe(true);
    }
  }
}

test("workflow routing: arrangement follows transitions rather than putting a same-category chain in one column", () => {
  const result = arrangeWorkflowGraph(
    workflow([
      ["a", "b"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e"],
    ]),
  );
  expect(result.a!.x).toBeLessThan(result.b!.x);
  expect(result.b!.x).toBeLessThan(result.c!.x);
  expect(result.c!.x).toBeLessThan(result.d!.x);
  expect(result.d!.x).toBeLessThan(result.e!.x);
  assertSeparated(result);
});

test("workflow routing: cycles and reverse edges keep distinct columns and leave downstream statuses after the cycle", () => {
  const value = workflow([
    ["a", "b"],
    ["b", "c"],
    ["c", "a"],
    ["c", "b"],
    ["c", "d"],
    ["d", "e"],
  ]);
  const result = arrangeWorkflowGraph(value);
  expect(result.a!.x).toBeLessThan(result.b!.x);
  expect(result.b!.x).toBeLessThan(result.c!.x);
  expect(result.c!.x).toBeLessThan(result.d!.x);
  expect(result.d!.x).toBeLessThan(result.e!.x);
  assertSeparated(result);
  const obstacles = value.states.map((state) => ({
    id: state.id,
    ...result[state.id]!,
    width: 224,
    height: 136,
  }));
  for (const edge of value.transitions!) {
    assertClear(route(edge.from, edge.to, obstacles).path, obstacles);
  }
});

test("workflow routing: branches, disconnected states and dangling transitions do not overlap cards", () => {
  const value = workflow([
    ["a", "b"],
    ["a", "c"],
    ["b", "d"],
    ["c", "d"],
    ["missing", "e"],
  ]);
  const result = arrangeWorkflowGraph(value);
  expect(result.b!.x).toBe(result.c!.x);
  expect(result.b!.y).not.toBe(result.c!.y);
  expect(result.d!.x).toBeGreaterThan(result.c!.x);
  expect(Object.keys(result).sort()).toEqual(["a", "b", "c", "d", "e"]);
  assertSeparated(result);
});
