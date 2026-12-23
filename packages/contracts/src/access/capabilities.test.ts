import {
  contactRecordCapabilities,
  containerCapabilities,
  fileRecordCapabilities,
  projectCapabilities,
  taskCapabilities,
} from "./capabilities";
import { expect, test } from "bun:test";

test.each([
  [undefined, false, false, false, false],
  ["view", false, false, false, false],
  ["comment", false, false, false, true],
  ["edit", true, false, false, true],
  ["owner", true, true, true, true],
] as const)(
  "an active project for %s",
  (level, canEdit, canManageAccess, canArchive, canAddDiscussionAgent) => {
    expect(projectCapabilities({ level, archived: false })).toEqual({
      canEdit,
      canManageAccess,
      canArchive,
      canAddDiscussionAgent,
    });
  },
);

test.each(["view", "comment", "edit", "owner"] as const)(
  "an archived project is read-only for %s; only owners may restore or delete it",
  (level) => {
    expect(projectCapabilities({ level, archived: true })).toEqual({
      canEdit: false,
      canManageAccess: false,
      canArchive: level === "owner",
      canAddDiscussionAgent: false,
    });
  },
);

test.each([
  [undefined, false],
  [null, false],
  ["view", false],
  ["comment", false],
  ["edit", true],
  ["owner", true],
] as const)(
  "task capabilities for %s keep editing separate from lifecycle actions",
  (level, editor) => {
    expect(taskCapabilities({ level, archived: false, projectArchived: false })).toEqual({
      canEdit: editor,
      canArchive: editor,
      canDelete: editor,
    });
    expect(taskCapabilities({ level, archived: true, projectArchived: false })).toEqual({
      canEdit: false,
      canArchive: editor,
      canDelete: editor,
    });
    for (const archived of [false, true])
      expect(taskCapabilities({ level, archived, projectArchived: true })).toEqual({
        canEdit: false,
        canArchive: false,
        canDelete: false,
      });
  },
);

test.each([
  ["view", false, false, false],
  ["comment", false, false, false],
  ["edit", true, false, true],
  ["owner", true, true, true],
] as const)("an active contact record for %s", (level, canEdit, canManageAccess, canArchive) => {
  expect(contactRecordCapabilities({ level, archived: false })).toEqual({
    canEdit,
    canManageAccess,
    canArchive,
  });
});

test("an archived contact record takes no edits or sharing; editors may restore it", () => {
  expect(contactRecordCapabilities({ level: "owner", archived: true })).toEqual({
    canEdit: false,
    canManageAccess: false,
    canArchive: true,
  });
  expect(contactRecordCapabilities({ level: "view", archived: true }).canArchive).toBe(false);
});

test.each([
  [undefined, false, false],
  [null, false, false],
  ["view", false, false],
  ["comment", false, false],
  ["edit", true, false],
  ["owner", true, true],
] as const)(
  "tables and interfaces separate editing from owner-only sharing and deletion for %s",
  (level, canEdit, owner) => {
    expect(containerCapabilities({ level })).toEqual({
      canEdit,
      canManageAccess: owner,
      canDelete: owner,
    });
  },
);

test.each([
  [undefined, false, false],
  [null, false, false],
  ["view", false, false],
  ["comment", false, false],
  ["edit", true, false],
  ["owner", true, true],
] as const)(
  "files and folders preserve inherited move and delete access for %s without direct sharing",
  (level, canEdit, owner) => {
    expect(fileRecordCapabilities({ level, entityId: "item", accessEntityId: "item" })).toEqual({
      canEdit,
      canManageAccess: owner,
      canDelete: owner,
      canMove: owner,
    });
    expect(fileRecordCapabilities({ level, entityId: "item", accessEntityId: "root" })).toEqual({
      canEdit,
      canManageAccess: false,
      canDelete: owner,
      canMove: owner,
    });
  },
);
