import { appEnabled, coreAppIds, requiredAppsForEntityType, updateApps } from "./index";
import { expect, test } from "bun:test";

test("older settings payloads preserve Interfaces without enabling optional apps", () => {
  expect(
    updateApps.parse({
      organizationId: "org",
      enabledApps: ["messages", "contacts", "agents", "files"],
    }).enabledApps,
  ).toEqual([...coreAppIds]);
  expect(requiredAppsForEntityType("interface")).toEqual([]);
});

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

test("settings reject missing core apps, duplicate apps, and unknown apps", () => {
  const core = coreAppIds;
  for (const enabledApps of [
    core.filter((app) => app !== "files"),
    ["tasks"],
    ["messages", "agents"],
    [...core, "tasks", "tasks"],
    [...core, "email"],
    [...core, "inbox"],
  ])
    expect(updateApps.safeParse({ organizationId: "org", enabledApps }).success).toBe(false);
  expect(updateApps.parse({ organizationId: "org", enabledApps: core }).enabledApps).toEqual([
    ...core,
  ]);
  const legacyPayload = core.filter((app) => app !== "interfaces");
  expect(
    updateApps.parse({ organizationId: "org", enabledApps: [...legacyPayload, "tasks"] })
      .enabledApps,
  ).toEqual([...legacyPayload, "tasks", "interfaces"]);
});
