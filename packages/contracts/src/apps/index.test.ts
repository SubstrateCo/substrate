import { appEnabled, requiredAppsForEntityType, updateApps } from "./index";
import { expect, test } from "bun:test";

test("core apps cannot be switched off and optional apps must be enabled explicitly", () => {
  for (const core of ["messages", "contacts", "interactions", "agents"] as const)
    expect(appEnabled([], core)).toBe(true);
  expect(appEnabled([], "tasks")).toBe(false);
  expect(appEnabled(["crm"], "crm")).toBe(true);
});

test("entity requirements distinguish app records from shared primitives", () => {
  for (const type of ["task", "project"])
    expect(requiredAppsForEntityType(type)).toEqual(["tasks"]);
  for (const type of ["account", "deal"]) expect(requiredAppsForEntityType(type)).toEqual(["crm"]);
  for (const type of ["contact", "contact_interaction", "actor", "unknown", "toString"])
    expect(requiredAppsForEntityType(type)).toEqual([]);
});

test("settings reject missing core apps, duplicate apps, and unknown apps", () => {
  const core = ["messages", "contacts", "interactions", "agents"] as const;
  for (const enabledApps of [
    ["tasks"],
    ["messages", "agents"],
    [...core, "crm", "crm"],
    [...core, "email"],
    [...core, "inbox"],
  ])
    expect(updateApps.safeParse({ organizationId: "org", enabledApps }).success).toBe(false);
  expect(updateApps.parse({ organizationId: "org", enabledApps: core }).enabledApps).toEqual([
    ...core,
  ]);
});
