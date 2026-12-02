import { leaseTools, toolApps } from "./registry.ts";
import { expect, test } from "bun:test";

for (const kind of ["main", "helper"] as const) {
  test(`${kind} leases omit disabled optional apps`, () => {
    const tools = leaseTools(kind);
    expect(tools).toContain("read_thread");
    expect(tools).toContain("search");
    expect(tools).not.toContain("list_tasks");
    expect(tools).not.toContain("list_crm_records");
    // Contacts, interactions and the generic record verbs are core, so they need no optional app.
    for (const name of [
      "list_contacts",
      "get_record",
      "list_related",
      "create_interaction",
      "update_interaction",
      "create_contact",
      "list_activity",
      "archive_record",
      "delete_records",
      "share_record",
      "list_file_records",
      "create_folder",
      "save_file",
      "update_file_record",
    ] as const)
      expect(tools).toContain(name);
    expect(leaseTools(kind, ["crm"])).toContain("list_crm_records");
  });
}

test("core tools need no app; app tools need only their own", () => {
  expect(toolApps("search")).toEqual([]);
  expect(toolApps("share_record")).toEqual([]);
  expect(toolApps("save_file")).toEqual([]);
  expect(toolApps("create_task")).toEqual(["tasks"]);
});
