import { managedResourceActions } from "./resources";
import { expect, test } from "bun:test";

test("admin cleanup requires archiving projects first and permits immediate channel deletion", () => {
  expect(managedResourceActions({ type: "project", archived: false })).toEqual(["archive"]);
  expect(managedResourceActions({ type: "channel", archived: false })).toEqual([
    "archive",
    "delete",
  ]);
  for (const type of ["project", "channel"] as const)
    expect(managedResourceActions({ type, archived: true })).toEqual(["restore", "delete"]);
});

test("admin cleanup offers only deletion for tables and interfaces", () => {
  for (const type of ["table", "interface"] as const)
    expect(managedResourceActions({ type, archived: false })).toEqual(["delete"]);
});
