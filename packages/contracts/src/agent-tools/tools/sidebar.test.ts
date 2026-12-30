import { recordTypes, sidebarRecordTypes } from "../../records/registry.ts";
import { toolApps } from "./registry.ts";
import { fieldValues } from "./shared.ts";
import { sidebarTools } from "./sidebar.ts";
import { expect, test } from "bun:test";

test("sidebar moves reject mixed addressing without dropping either set of IDs", () => {
  const recordIds = [crypto.randomUUID()];
  const conversationIds = [crypto.randomUUID()];
  const schema = sidebarTools.update_sidebar_sections.input;
  const input = (recordType?: "interface") => ({
    requestId: crypto.randomUUID(),
    ...(recordType && { recordType }),
    updates: [{ action: "move", section: "Work", recordIds, conversationIds }],
  });
  for (const recordType of [undefined, "interface"] as const)
    expect(schema.safeParse(input(recordType)).success).toBe(false);
  for (const fields of [{ recordIds }, { afterRecordId: null }, {}])
    expect(
      schema.safeParse({
        requestId: crypto.randomUUID(),
        updates: [{ action: "move", section: "Work", ...fields }],
      }).success,
    ).toBe(false);
  expect(
    schema.parse({
      requestId: crypto.randomUUID(),
      recordType: "interface",
      updates: [{ action: "move", section: "Work", recordIds }],
    }).updates[0],
  ).toMatchObject({ recordIds });
  expect(
    schema.parse({
      requestId: crypto.randomUUID(),
      updates: [{ action: "move", section: "Work", conversationIds }],
    }).updates[0],
  ).toMatchObject({ conversationIds });
});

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
