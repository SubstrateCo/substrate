import { appEnabled, coreAppIds, requiredAppsForEntityType } from "./index";
import { expect, test } from "bun:test";

test("core apps cannot be switched off and optional apps must be enabled explicitly", () => {
  for (const core of coreAppIds) expect(appEnabled([], core)).toBe(true);
  expect(appEnabled([], "tasks")).toBe(false);
  expect(appEnabled(["tasks"], "tasks")).toBe(true);
  expect(appEnabled([], "tables")).toBe(false);
  expect(appEnabled(["tables"], "tables")).toBe(true);
});

test("entity requirements distinguish app records from shared primitives", () => {
  for (const type of ["task", "project"])
    expect(requiredAppsForEntityType(type)).toEqual(["tasks"]);
  for (const type of ["table", "table_row"])
    expect(requiredAppsForEntityType(type)).toEqual(["tables"]);
  for (const type of [
    "contact",
    "company",
    "actor",
    "file",
    "file_folder",
    "interface",
    "unknown",
    "toString",
  ])
    expect(requiredAppsForEntityType(type)).toEqual([]);
});
