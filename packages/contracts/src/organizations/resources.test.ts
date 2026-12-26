import { managedResourceActions } from "./resources";
import { expect, test } from "bun:test";

test("table resources offer reversible archive and preserve permanent deletion", () => {
  expect(managedResourceActions({ type: "table", archived: false })).toEqual(["archive", "delete"]);
  expect(managedResourceActions({ type: "table", archived: true })).toEqual(["restore", "delete"]);
});
