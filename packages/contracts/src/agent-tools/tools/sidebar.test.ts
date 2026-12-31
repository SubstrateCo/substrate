import { recordTypes, sidebarRecordTypes } from "../../records/registry.ts";
import { toolApps } from "./registry.ts";
import { fieldValues } from "./shared.ts";
import { sidebarTools } from "./sidebar.ts";
import { expect, test } from "bun:test";

test("shared sidebar tools gate every supported type and declare every replay reference", () => {
  for (const recordType of sidebarRecordTypes)
    expect(toolApps("list_sidebar_sections", { recordType })).toEqual(recordTypes[recordType].apps);
  const recordId = crypto.randomUUID();
  const afterRecordId = crypto.randomUUID();
  const input = {
    requestId: crypto.randomUUID(),
    recordType: "table" as const,
    updates: [{ action: "move" as const, recordIds: [recordId], section: "Work", afterRecordId }],
  };
  expect(toolApps("update_sidebar_sections", input)).toEqual(["tables"]);
  expect(
    sidebarTools.update_sidebar_sections.targets.flatMap((target) =>
      fieldValues(input, target.field),
    ),
  ).toEqual([recordId, afterRecordId]);
});
