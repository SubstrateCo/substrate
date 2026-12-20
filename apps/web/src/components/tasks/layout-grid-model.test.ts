import type { TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import {
  changeLayoutPlacement,
  initialLayoutPlacements,
  layoutNearestRow,
  layoutRowOffset,
  layoutVisualItemOrder,
} from "./layout-grid-model";
import { describe, expect, test } from "bun:test";

const section: TaskLayoutSection = {
  id: "f21c16ca-8be0-48ee-a54f-83cf3f34a930",
  name: "Task",
  columns: 2,
  collapsed: false,
  items: ["status", "assignee", "description"],
};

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

  test("snaps a resized block and pushes collisions down without losing fields", () => {
    const next = changeLayoutPlacement(section, "status", { x: -2, y: 0, w: 12.2, h: 2 });
    expect(next.items).toEqual(section.items);
    expect(next.placements).toEqual({
      status: { x: 0, y: 0, w: 12, h: 2 },
      assignee: { x: 6, y: 2, w: 6, h: 1 },
      description: { x: 0, y: 2, w: 6, h: 1 },
    });
  });

  test("a moved block wins its destination and reflow is deterministic", () => {
    const placement = { x: 0, y: 0, w: 6, h: 3 };
    const next = changeLayoutPlacement(section, "description", placement);
    expect(next.placements?.description).toEqual(placement);
    expect(next.placements?.status.y).toBe(3);
    expect(changeLayoutPlacement(section, "description", placement)).toEqual(next);
    expect(section.items).toEqual(["status", "assignee", "description"]);
  });

  test("ignores stale placement keys and supports partially placed sections", () => {
    const placements = initialLayoutPlacements({
      ...section,
      placements: { removed: { x: 0, y: 0, w: 12, h: 8 }, status: { x: 0, y: 2, w: 12, h: 1 } },
    });
    expect(Object.keys(placements)).toEqual(section.items);
    expect(placements.status).toEqual({ x: 0, y: 2, w: 12, h: 1 });
    expect(placements.assignee).toEqual({ x: 6, y: 0, w: 6, h: 1 });
  });
});
