import type { TaskLayout } from "@substrate/contracts/tasks/layouts";

import {
  placeLayoutItem,
  removeLayoutItem,
  reorderLayoutSection,
  updateLayoutSection,
} from "./layout-editing";
import {
  recordLayoutEdit,
  redoLayoutEdit,
  undoLayoutEdit,
  type LayoutHistory,
} from "@/components/layout/sheet-editor/layout-history";
import { countArrayReads } from "@/test-support/array-reads";
import { describe, expect, test } from "bun:test";

describe("task layout editing", () => {
  function fixture(): TaskLayout {
    return {
      id: "layout",
      name: "Layout",
      sections: [
        {
          id: "properties",
          name: "Properties",
          columns: 2,
          collapsed: false,
          items: ["status", "assignee", "dueDate"],
        },
        { id: "work", name: "Work", columns: 1, collapsed: true, items: ["description"] },
      ],
    };
  }

  test("moving an item to another section preserves its neighbors and removes the old placement", () => {
    const layout = fixture();
    const next = placeLayoutItem(layout, "assignee", "work");
    expect(next.sections.map((section) => section.items)).toEqual([
      ["status", "dueDate"],
      ["description", "assignee"],
    ]);
    expect(layout.sections[0]!.items).toEqual(["status", "assignee", "dueDate"]);
  });

  test("placing an existing item appends it once", () => {
    const layout = fixture();
    expect(placeLayoutItem(layout, "status", "properties").sections[0]!.items).toEqual([
      "assignee",
      "dueDate",
      "status",
    ]);
  });

  test("adding a palette item appends without losing existing section settings", () => {
    const next = placeLayoutItem(fixture(), "priority", "work");
    expect(next.sections[1]).toEqual({
      id: "work",
      name: "Work",
      columns: 1,
      collapsed: true,
      items: ["description", "priority"],
    });
  });

  test("a missing destination does not remove an existing item", () => {
    const layout = fixture();
    expect(placeLayoutItem(layout, "status", "removed")).toEqual(layout);
  });

  test("section reordering keeps its properties and item grouping", () => {
    const layout = fixture();
    const next = reorderLayoutSection(layout, "properties", 1);
    expect(next.sections.map((section) => section.id)).toEqual(["work", "properties"]);
    expect(next.sections[1]).toEqual(layout.sections[0]);
  });

  test("editing a populated section drops obsolete placements in one pass over its items", () => {
    const ids = Array.from({ length: 48 }, (_, i) => `field-${i}`);
    const items = [...ids];
    const reads = countArrayReads(items);
    const placements = Object.fromEntries(
      [...ids, "removed"].map((id, y) => [id, { x: 0, y, w: 6, h: 1 }]),
    );
    const next = updateLayoutSection(fixture(), "properties", { items, placements });
    expect(Object.keys(next.sections[0]!.placements!)).toEqual(ids);
    expect(reads()).toBeLessThanOrEqual(ids.length);
  });

  test("section property edits leave other sections and content unchanged", () => {
    const next = updateLayoutSection(fixture(), "properties", {
      columns: 1,
      collapsed: true,
      name: "Details",
    });
    expect(next.sections[0]).toEqual({
      id: "properties",
      name: "Details",
      columns: 1,
      collapsed: true,
      items: ["status", "assignee", "dueDate"],
    });
    expect(next.sections[1]).toEqual(fixture().sections[1]);
  });

  test("moving a positioned block to another section preserves its size and keeps neighboring placements", () => {
    const layout = fixture();
    layout.sections[0]!.placements = {
      status: { x: 0, y: 0, w: 6, h: 2 },
      assignee: { x: 6, y: 0, w: 6, h: 2 },
    };
    layout.sections[1]!.placements = { description: { x: 0, y: 0, w: 12, h: 4 } };
    const next = placeLayoutItem(layout, "assignee", "work");
    expect(next.sections[0]!.placements).toEqual({ status: { x: 0, y: 0, w: 6, h: 2 } });
    expect(next.sections[1]!.placements).toEqual({
      description: { x: 0, y: 0, w: 12, h: 4 },
      assignee: { x: 0, y: 4, w: 6, h: 2 },
    });
    expect(next.sections[1]!.items).toEqual(["description", "assignee"]);
  });

  test("cross-section moves preserve the effective standard block size without changing palette defaults", () => {
    const layout = fixture();
    const moved = placeLayoutItem(layout, "status", "work");
    expect(moved.sections[1]!.placements).toEqual({
      description: { x: 0, y: 0, w: 12, h: 1 },
      status: { x: 0, y: 1, w: 6, h: 1 },
    });
    const added = placeLayoutItem(layout, "priority", "work");
    expect(added.sections[1]!.placements).toBeUndefined();
    expect(layout.sections[0]!.placements).toBeUndefined();
  });

  test("reordering a positioned block within the same section keeps its geometry", () => {
    const layout = fixture();
    layout.sections[0]!.placements = { status: { x: 0, y: 0, w: 6, h: 2 } };
    const next = placeLayoutItem(layout, "status", "properties");
    expect(next.sections[0]!.placements).toEqual(layout.sections[0]!.placements);
  });

  test("moving a block to the fallback removes its placement so it cannot reserve space after re-adding", () => {
    const layout = fixture();
    layout.sections[0]!.placements = { status: { x: 0, y: 0, w: 6, h: 2 } };
    const hidden = removeLayoutItem(layout, "status");
    expect(hidden.sections[0]!.items).toEqual(["assignee", "dueDate"]);
    expect(hidden.sections[0]!.placements).toEqual({});
    const restored = placeLayoutItem(hidden, "status", "work");
    expect(restored.sections[1]!.placements).toBeUndefined();
  });

  test("section item edits prune placements for omitted blocks", () => {
    const layout = fixture();
    layout.sections[0]!.placements = {
      status: { x: 0, y: 0, w: 6, h: 2 },
      assignee: { x: 6, y: 0, w: 6, h: 2 },
    };
    const next = updateLayoutSection(layout, "properties", { items: ["assignee"] });
    expect(next.sections[0]!.placements).toEqual({ assignee: { x: 6, y: 0, w: 6, h: 2 } });
  });

  test("undo and redo restore section membership, geometry, and section settings together", () => {
    const layout = fixture();
    layout.sections[0]!.placements = { status: { x: 0, y: 0, w: 6, h: 2 } };
    const initial: LayoutHistory<TaskLayout> = { past: [], present: layout, future: [] };
    const moved = recordLayoutEdit(initial, placeLayoutItem(layout, "status", "work"));
    const renamed = recordLayoutEdit(moved, { ...moved.present, name: "Release" });
    const undoRename = undoLayoutEdit(renamed);
    expect(undoRename.present).toEqual(moved.present);
    const undoMove = undoLayoutEdit(undoRename);
    expect(undoMove.present).toEqual(layout);
    expect(redoLayoutEdit(undoMove).present).toEqual(moved.present);
    expect(redoLayoutEdit(redoLayoutEdit(undoMove)).present).toEqual(renamed.present);
  });

  test("a new edit after undo clears redo rather than overwriting the new layout", () => {
    const layout = fixture();
    const initial: LayoutHistory<TaskLayout> = { past: [], present: layout, future: [] };
    const renamed = recordLayoutEdit(initial, { ...layout, name: "Old branch" });
    const undone = undoLayoutEdit(renamed);
    const edited = recordLayoutEdit(undone, { ...layout, name: "New branch" });
    expect(redoLayoutEdit(edited).present.name).toBe("New branch");
    expect(edited.future).toEqual([]);
  });

  test("a no-op layout update does not add an undo step or discard redo", () => {
    const layout = fixture();
    const initial: LayoutHistory<TaskLayout> = { past: [], present: layout, future: [] };
    const undone = undoLayoutEdit(recordLayoutEdit(initial, { ...layout, name: "Renamed" }));
    const next = recordLayoutEdit(undone, { ...layout });
    expect(next.past).toHaveLength(0);
    expect(redoLayoutEdit(next).present.name).toBe("Renamed");
  });
});
