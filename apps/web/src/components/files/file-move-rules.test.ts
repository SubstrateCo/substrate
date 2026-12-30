import type { LibraryRecord } from "@substrate/contracts/files/library";

import { browsableMoveFolder, canMoveFilesTo, topLevelMoveItems } from "./file-move-rules";
import { describe, expect, test } from "bun:test";

function record(overrides: Partial<LibraryRecord> = {}): LibraryRecord {
  return {
    entityId: "source",
    entityType: "file_folder",
    name: "Source",
    parentFolderId: "access-root",
    accessEntityId: "access-root",
    level: "owner",
    archived: false,
    contentType: null,
    size: null,
    file: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    path: [{ entityId: "access-root", name: "Root" }],
    ...overrides,
  };
}

describe("file move destinations", () => {
  test("a page of destinations checks each selected item's access only once", () => {
    let reads = 0;
    const items = Array.from({ length: 20 }, (_, index) => ({
      ...record({ entityId: `source-${index}` }),
      get level(): LibraryRecord["level"] {
        reads++;
        return index === 19 ? "edit" : "owner";
      },
    }));
    const folders = Array.from({ length: 50 }, (_, index) =>
      record({ entityId: `folder-${index}`, accessEntityId: index ? "access-root" : "outside" }),
    );
    const choices = folders.filter(browsableMoveFolder(items));
    expect(choices).toEqual(folders.slice(1));
    expect(reads).toBeLessThanOrEqual(items.length);
  });

  test("moving a selected folder keeps selected descendants inside it", () => {
    const parent = record();
    const child = record({
      entityId: "child",
      path: [{ entityId: parent.entityId, name: parent.name }],
    });
    const other = record({ entityId: "other" });
    expect(topLevelMoveItems([parent, child, other]).map((item) => item.entityId)).toEqual([
      parent.entityId,
      other.entityId,
    ]);
  });

  test("editors can browse only destinations in their inherited access root", () => {
    const item = record({ level: "edit" });
    const sibling = record({ entityId: "sibling", level: "edit" });
    expect(canMoveFilesTo([item], sibling)).toBe(true);
    expect(canMoveFilesTo([item], null)).toBe(false);
    const other = record({ entityId: "other", accessEntityId: "other", level: "edit" });
    expect(browsableMoveFolder([item])(other)).toBe(false);
    expect(browsableMoveFolder([item])(sibling)).toBe(true);
    expect(browsableMoveFolder([item, other])(sibling)).toBe(false);
  });

  test("folders and descendants cannot be browsed or selected as destinations", () => {
    const item = record();
    const descendant = record({
      entityId: "grandchild",
      path: [
        { entityId: "access-root", name: "Root" },
        { entityId: item.entityId, name: item.name },
        { entityId: "child", name: "Child" },
      ],
    });
    const browsable = browsableMoveFolder([item]);
    expect(browsable(item)).toBe(false);
    expect(browsable(descendant)).toBe(false);
    expect(canMoveFilesTo([item], descendant)).toBe(false);
    const childWithoutPath = record({
      entityId: "direct-child",
      parentFolderId: item.entityId,
      path: undefined,
    });
    expect(browsable(childWithoutPath)).toBe(false);
    expect(canMoveFilesTo([item], childWithoutPath)).toBe(false);
  });

  test("owners may move to root, but root items cannot be moved to their current location", () => {
    expect(canMoveFilesTo([record()], null)).toBe(true);
    expect(canMoveFilesTo([record({ parentFolderId: null })], null)).toBe(false);
    const directEditor = record({ entityId: "access-root", level: "edit" });
    expect(canMoveFilesTo([directEditor], record({ entityId: "destination" }))).toBe(false);
  });

  test("bulk destinations must satisfy every item's access and ancestry rules", () => {
    const owner = record();
    const editor = record({ entityId: "edited", level: "edit" });
    const outside = record({ entityId: "outside", accessEntityId: "outside" });
    expect(canMoveFilesTo([owner], outside)).toBe(true);
    expect(canMoveFilesTo([owner, editor], outside)).toBe(false);
    expect(canMoveFilesTo([owner, editor], record({ entityId: "destination" }))).toBe(true);
  });

  test("view-only and archived destinations cannot accept a move", () => {
    const item = record();
    expect(canMoveFilesTo([item], record({ entityId: "destination", level: "view" }))).toBe(false);
    expect(canMoveFilesTo([item], record({ entityId: "destination", archived: true }))).toBe(false);
    expect(canMoveFilesTo([], null)).toBe(false);
  });
});
