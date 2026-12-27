import { fileShortcutPage, toggleFileStar, visitFile } from "./file-shortcut-state";
import { preferences } from "@/lib/device-preferences";
import { describe, expect, test } from "bun:test";

describe("file shortcuts", () => {
  test("revisiting moves one ID to the front and bounds stored history", () => {
    const ids = Array.from({ length: 50 }, (_, index) => `file-${index}`);
    expect(visitFile(ids, "file-20")).toEqual(["file-20", ...ids.filter((id) => id !== "file-20")]);
    const visited = visitFile(ids, "new");
    expect(visited).toHaveLength(50);
    expect(visited[0]).toBe("new");
    expect(visited).not.toContain("file-49");
  });

  test("stars toggle without changing the order of the remaining records", () => {
    expect(toggleFileStar(["a", "b"], "c")).toEqual(["c", "a", "b"]);
    expect(toggleFileStar(["a", "b", "c"], "b")).toEqual(["a", "c"]);
  });

  test("the request budget is five distinct latest IDs with no backfill", () => {
    const ids = ["a", "a", "b", "c", "d", "e", "f"];
    expect(fileShortcutPage(ids)).toEqual({
      ids: ["a", "b", "c", "d", "e"],
      page: 0,
      pages: 2,
    });
    expect(fileShortcutPage(ids, 1)).toEqual({ ids: ["f"], page: 1, pages: 2 });
  });

  test("a shortened list clamps the current page and an empty list stays on page zero", () => {
    expect(fileShortcutPage(["a", "b"], 9)).toEqual({ ids: ["a", "b"], page: 0, pages: 1 });
    expect(fileShortcutPage([], 2)).toEqual({ ids: [], page: 0, pages: 0 });
  });

  test("record pointers and section state are isolated by user and organization", () => {
    for (const preference of [
      preferences.recentFiles,
      preferences.starredFiles,
      preferences.fileShortcutSections,
    ]) {
      const key = preference({ userId: "alice", organizationId: "one" }).key;
      expect(key).not.toBe(preference({ userId: "bob", organizationId: "one" }).key);
      expect(key).not.toBe(preference({ userId: "alice", organizationId: "two" }).key);
    }
  });
});
