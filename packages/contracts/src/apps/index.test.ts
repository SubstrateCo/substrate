import { appEnabled, coreAppIds, requiredAppsForEntityType, updateApps } from "./index";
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

test("only Interfaces may be absent from core apps and apps must be unique", () => {
  const core = coreAppIds;
  for (const enabledApps of [core.filter((app) => app !== "files"), [...core, "tasks", "tasks"]])
    expect(updateApps.safeParse({ organizationId: "org", enabledApps }).success).toBe(false);
  const enabledApps = core.filter((app) => app !== "interfaces");
  expect(updateApps.safeParse({ organizationId: "org", enabledApps }).success).toBe(true);
});
