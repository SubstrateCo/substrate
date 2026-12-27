import type { AppId } from "../../apps/index.ts";
import { externalServerTools, leaseTools, toolApps } from "./registry.ts";
import { expect, test } from "bun:test";

test("main leases omit disabled optional apps", () => {
  const tools = leaseTools("main");
  expect(tools).toContain("read_thread");
  expect(tools).toContain("search");
  expect(tools).not.toContain("list_tasks");
  // Contacts and the generic record verbs are core, so they need no optional app.
  for (const name of [
    "list_contacts",
    "get_records",
    "list_related",
    "create_contacts",
    "list_activity",
    "archive_records",
    "delete_records",
    "share_records",
    "list_file_records",
    "create_folders",
    "create_files",
    "update_file_records",
  ] as const)
    expect(tools).toContain(name);
});

test("core tools need no app; app tools need only their own", () => {
  expect(toolApps("search")).toEqual([]);
  expect(toolApps("share_records")).toEqual([]);
  expect(toolApps("create_files")).toEqual([]);
  expect(toolApps("create_tasks")).toEqual(["tasks"]);
});

for (const [catalog, toolsFor] of [
  ["native", (apps: readonly AppId[]) => leaseTools("main", apps)],
  ["external", externalServerTools],
] as const) {
  test(`${catalog} offers one contact editor for profiles, details and affiliations`, () => {
    const names = toolsFor([]);
    expect(names).toContain("update_contacts");
    expect(names).not.toContain("change_contact_detail");
    expect(names).not.toContain("set_contact_affiliation");
    expect(names).not.toContain("remove_contact_affiliation");
  });
  for (const apps of [[], ["calendar"]] as const) {
    test(`${catalog} catalogs omit configuration tools without a variant app (${apps.join(",")})`, () => {
      const tools = toolsFor(apps);
      expect(tools).not.toContain("read_object_configuration");
      expect(tools).not.toContain("publish_object_configuration");
      expect(tools).toContain("search");
      expect(tools).toContain("get_records");
    });
  }

  for (const apps of [["tasks"], ["tasks", "calendar"], ["tables"], ["tasks", "tables"]] as const) {
    test(`${catalog} catalogs retain configuration tools with ${apps.join(",")}`, () => {
      const tools = toolsFor(apps);
      expect(tools).toContain("read_object_configuration");
      expect(tools).toContain("publish_object_configuration");
      expect(tools.includes("create_tasks")).toBe(apps.some((app) => app === "tasks"));
      expect(tools.includes("create_custom_tables")).toBe(apps.some((app) => app === "tables"));
    });
  }
}
