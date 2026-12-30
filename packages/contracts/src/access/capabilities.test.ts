import {
  contactRecordCapabilities,
  projectCapabilities,
  recordCapabilities,
  taskCapabilities,
} from "./capabilities";
import { expect, test } from "bun:test";

test("an absent grant exposes no record actions", () => {
  for (const type of ["task", "project", "file", "calendar_event"] as const)
    expect(recordCapabilities(type, { level: null, archived: false })).toEqual({
      canView: false,
      canComment: false,
      canEdit: false,
      canEditStructure: false,
      canManageAccess: false,
      canShare: false,
      canArchive: false,
      canDelete: false,
    });
});

test("only direct file owners can share; inherited owners can still delete", () => {
  for (const type of ["file", "file_folder"] as const) {
    const owner = { level: "owner", archived: false } as const;
    expect(recordCapabilities(type, { ...owner, inherited: false }).canShare).toBe(true);
    expect(recordCapabilities(type, { ...owner, inherited: true })).toMatchObject({
      canShare: false,
      canEdit: true,
      canDelete: true,
      canArchive: false,
      canComment: false,
    });
    expect(recordCapabilities(type, { ...owner, archived: true, inherited: false })).toMatchObject({
      canShare: false,
      canEdit: false,
      canDelete: true,
    });
  }
});

test.each(["project", "table", "interface"] as const)(
  "%s owners must archive before deletion",
  (type) => {
    const owner = { level: "owner", archived: false, inherited: false } as const;
    expect(recordCapabilities(type, owner)).toMatchObject({ canShare: true, canDelete: false });
    expect(recordCapabilities(type, { ...owner, archived: true })).toMatchObject({
      canShare: false,
      canEditStructure: false,
      canComment: false,
      canDelete: true,
    });
    expect(recordCapabilities(type, { level: "edit", archived: true }).canDelete).toBe(false);
  },
);

test("editors can change interface definitions; table structure and project fields require ownership", () => {
  for (const type of ["project", "table", "interface"] as const) {
    expect(recordCapabilities(type, { level: "edit", archived: false })).toMatchObject({
      canEdit: true,
      canEditStructure: type === "interface",
    });
    expect(recordCapabilities(type, { level: "owner", archived: false }).canEditStructure).toBe(
      true,
    );
    expect(recordCapabilities(type, { level: "comment", archived: false }).canEditStructure).toBe(
      false,
    );
  }
  expect(recordCapabilities("task", { level: "owner", archived: false }).canEditStructure).toBe(
    false,
  );
});

test("only table owners archive or restore; archived tables and their rows are read-only", () => {
  for (const archived of [false, true]) {
    for (const level of ["view", "comment", "edit", "owner"] as const) {
      expect(recordCapabilities("table", { level, archived }).canArchive).toBe(level === "owner");
    }
  }
  expect(recordCapabilities("table", { level: "owner", archived: true })).toMatchObject({
    canView: true,
    canEdit: false,
    canShare: false,
    canArchive: true,
    canDelete: true,
  });
  expect(
    recordCapabilities("table_row", {
      level: "owner",
      archived: false,
      containerArchived: true,
    }),
  ).toMatchObject({ canView: true, canEdit: false, canComment: false, canArchive: false });
});

test("commenting follows the record and container; sharing stays on shareable roots", () => {
  for (const type of ["task", "contact", "company", "calendar_event"] as const) {
    const access = { level: "comment", archived: false } as const;
    expect(recordCapabilities(type, access)).toMatchObject({ canComment: true, canEdit: false });
    expect(recordCapabilities(type, { ...access, containerArchived: true }).canComment).toBe(false);
    expect(recordCapabilities(type, { ...access, level: "owner", inherited: false }).canShare).toBe(
      false,
    );
  }
});

test.each([
  [undefined, false, false, false],
  ["view", false, false, false],
  ["comment", false, false, false],
  ["edit", true, false, false],
  ["owner", true, true, true],
] as const)("an active project for %s", (level, canEdit, canManageAccess, canArchive) => {
  expect(projectCapabilities({ level, archived: false })).toEqual({
    canEdit,
    canManageAccess,
    canArchive,
  });
});

test.each(["view", "comment", "edit", "owner"] as const)(
  "an archived project is read-only for %s; only owners may restore or delete it",
  (level) => {
    expect(projectCapabilities({ level, archived: true })).toEqual({
      canEdit: false,
      canManageAccess: false,
      canArchive: level === "owner",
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
