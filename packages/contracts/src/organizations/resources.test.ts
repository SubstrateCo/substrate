import { managedResourceActions } from "./resources";
import { expect, test } from "bun:test";

test.each(["interface", "table", "channel"] as const)(
  "%s resources offer reversible archive and preserve permanent deletion",
  (type) => {
    expect(managedResourceActions({ type, archived: false })).toEqual(["archive", "delete"]);
    expect(managedResourceActions({ type, archived: true })).toEqual(["restore", "delete"]);
  },
);

test("project resources require archiving before permanent deletion", () => {
  expect(managedResourceActions({ type: "project", archived: false })).toEqual(["archive"]);
  expect(managedResourceActions({ type: "project", archived: true })).toEqual([
    "restore",
    "delete",
  ]);
});
