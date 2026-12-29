import {
  taskLayoutItemValues,
  type TaskLayoutPlacement,
  type TaskLayoutSection,
} from "@substrate/contracts/tasks/layouts";

import {
  changeLayoutPlacement,
  initialLayoutPlacements,
  layoutNearestRow,
  layoutRowOffset,
  layoutVisualItemOrder,
  reflowLayoutPlacements,
} from "@/components/layout/sheet-editor/layout-grid-model";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { describe, expect, test } from "bun:test";

const section: TaskLayoutSection = {
  id: "f21c16ca-8be0-48ee-a54f-83cf3f34a930",
  name: "Task",
  columns: 2,
  collapsed: false,
  items: ["status", "assignee", "description"],
};

const savedPlacement = gen.int(1, 12).flatMap((w) =>
  gen.record({
    x: gen.int(0, 12 - w),
    y: gen.int(0, 20),
    w: gen.constant(w),
    h: gen.int(1, 100),
  }),
);
const dragUnit = (max: number) => gen.int(-16, max * 4).map((value) => value / 4);
const dragPlacement = gen.record({
  x: dragUnit(16),
  y: dragUnit(20),
  w: dragUnit(16),
  h: dragUnit(104),
});
const layoutSection = gen
  .record({
    columns: gen.constantFrom(1, 2),
    entries: gen.array(gen.option(savedPlacement, { nil: undefined }), {
      minLength: 1,
      maxLength: taskLayoutItemValues.length,
    }),
  })
  .map(({ columns, entries }): TaskLayoutSection => {
    const items = taskLayoutItemValues.slice(0, entries.length);
    const placements: Record<string, TaskLayoutPlacement> = {};
    entries.forEach((placement, index) => {
      if (placement) placements[items[index]!] = placement;
    });
    return { ...section, columns, items, placements };
  });
const editableSection = layoutSection.flatMap((value) =>
  gen.constantFrom(...value.items).map((id) => ({ section: value, id })),
);

function expectSafePlacements(
  source: TaskLayoutSection,
  placements: Record<string, TaskLayoutPlacement>,
) {
  expect(Object.keys(placements).sort()).toEqual([...source.items].sort());
  const blocks = Object.values(placements);
  for (const [index, block] of blocks.entries()) {
    expect(Object.values(block).every(Number.isInteger)).toBe(true);
    expect(block.x).toBeGreaterThanOrEqual(0);
    expect(block.x + block.w).toBeLessThanOrEqual(12);
    expect(block.y).toBeGreaterThanOrEqual(0);
    expect(block.w).toBeGreaterThanOrEqual(1);
    expect(block.h).toBeGreaterThanOrEqual(1);
    expect(block.h).toBeLessThanOrEqual(100);
    for (const other of blocks.slice(index + 1)) {
      const sharedWidth =
        Math.min(block.x + block.w, other.x + other.w) - Math.max(block.x, other.x);
      const sharedHeight =
        Math.min(block.y + block.h, other.y + other.h) - Math.max(block.y, other.y);
      expect(sharedWidth <= 0 || sharedHeight <= 0).toBe(true);
    }
  }
}

describe("task layout placement", () => {
  test("narrow visual order respects saved rows then columns without changing source order", () => {
    const placed = {
      ...section,
      placements: {
        status: { x: 6, y: 2, w: 6, h: 1 },
        assignee: { x: 0, y: 2, w: 6, h: 1 },
        description: { x: 0, y: 0, w: 12, h: 1 },
      },
    };
    expect(layoutVisualItemOrder(placed)).toEqual(["description", "assignee", "status"]);
    expect(placed.items).toEqual(["status", "assignee", "description"]);
  });

  test("row snapping follows grown content tracks and the current gap", () => {
    expect(layoutRowOffset([180, 32], 1, 8)).toBe(188);
    expect(layoutNearestRow([180, 32], 188, 8)).toBe(1);
    expect(layoutNearestRow([260, 32], 268, 8)).toBe(1);
    expect(layoutRowOffset([180, 32], 2, 16)).toBe(244);
    expect(layoutNearestRow([180, 32], 244, 16)).toBe(2);
  });
  test("preserves default row order and half widths without writing placements", () => {
    expect(initialLayoutPlacements(section)).toEqual({
      status: { x: 0, y: 0, w: 6, h: 1 },
      assignee: { x: 6, y: 0, w: 6, h: 1 },
      description: { x: 0, y: 1, w: 6, h: 1 },
    });
    expect(section.placements).toBeUndefined();
  });

  test("ignores stale placement keys and preserves saved positions in partial sections", () => {
    const placements = initialLayoutPlacements({
      ...section,
      placements: { removed: { x: 0, y: 0, w: 12, h: 8 }, status: { x: 0, y: 2, w: 12, h: 1 } },
    });
    expect(Object.keys(placements)).toEqual(section.items);
    expect(placements.status).toEqual({ x: 0, y: 2, w: 12, h: 1 });
    expect(placements.assignee).toEqual({ x: 6, y: 0, w: 6, h: 1 });
  });

  propTest(
    "initial layouts preserve fields and resolve collisions without mutation",
    property(layoutSection, (source) => {
      const before = structuredClone(source);
      const placements = initialLayoutPlacements(source);
      expectSafePlacements(source, placements);
      expect(source).toEqual(before);
      expect(reflowLayoutPlacements(source.items, placements)).toEqual(placements);
    }).example([{ ...section, items: [] }]),
  );

  test("a moved block wins its destination and pushes its neighbor down", () => {
    const placement = { x: 0, y: 0, w: 6, h: 3 };
    const next = changeLayoutPlacement(section, "description", placement);
    expect(next.placements?.description).toEqual(placement);
    expect(next.placements?.status?.y).toBe(3);
  });

  propTest(
    "dragging and resizing preserve fields and produce stable, bounded, collision-free layouts",
    property(editableSection, dragPlacement, ({ section: source, id }, placement) => {
      const before = structuredClone(source);
      const next = changeLayoutPlacement(source, id, placement);
      expect(next.items).toEqual(source.items);
      expectSafePlacements(source, next.placements!);
      expect(source).toEqual(before);
      expect(changeLayoutPlacement(next, id, placement)).toEqual(next);
    }),
  );

  test("an oversized drag snaps to full width and pushes both neighbors below it", () => {
    const { placements } = changeLayoutPlacement(section, "status", { x: -2, y: 0, w: 12.2, h: 2 });
    expect(placements?.status).toEqual({ x: 0, y: 0, w: 12, h: 2 });
    expect(placements?.assignee?.y).toBe(2);
    expect(placements?.description?.y).toBe(2);
  });

  propTest(
    "an active block keeps any valid requested destination despite collisions",
    property(editableSection, savedPlacement, ({ section: source, id }, placement) => {
      const next = changeLayoutPlacement(source, id, placement);
      expect(next.placements?.[id]).toEqual(placement);
      expectSafePlacements(source, next.placements!);
    }),
  );
});
