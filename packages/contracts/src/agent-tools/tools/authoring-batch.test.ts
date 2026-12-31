import { interfaceTools } from "./interfaces.ts";
import { mcpTools } from "./registry.ts";
import { createdRecordIds, fieldValues } from "./shared.ts";
import { tableTools } from "./tables.ts";
import { expect, test } from "bun:test";

const definition = { sources: [], root: { type: "Text", props: { text: "Synthetic" } } };

test("authoring receipts identify all creations for replay and agent tracking", () => {
  const recordIds = [crypto.randomUUID(), crypto.randomUUID()];
  for (const tool of [interfaceTools.create_interfaces, tableTools.create_custom_tables]) {
    const records = recordIds.map((recordId) => ({ recordId, detail: {} }));
    expect(createdRecordIds({ records }, tool.creates)).toEqual(recordIds);
    expect(createdRecordIds({ records: [], recordIds }, tool.creates)).toEqual(recordIds);
  }
});

test("batch authoring metadata resolves every nested source and versioned target", () => {
  const requestId = crypto.randomUUID();
  const tableId = crypto.randomUUID();
  const sourceMessageId = crypto.randomUUID();
  const sourced = {
    ...definition,
    sources: [{ key: "items", tableId, columns: [crypto.randomUUID()] }],
  };
  const created = interfaceTools.create_interfaces.input.parse({
    requestId,
    records: [{ name: "Plan", definition: sourced, sourceMessageId }],
  });
  expect(fieldValues(created, interfaceTools.create_interfaces.targets[2].field)).toEqual([
    sourceMessageId,
  ]);
  expect(fieldValues(created, interfaceTools.create_interfaces.targets[3].field)).toEqual([
    tableId,
  ]);
  const interfaceId = crypto.randomUUID();
  const updated = interfaceTools.update_interfaces.input.parse({
    requestId,
    updates: [{ interfaceId, expectedVersion: 1, definition: sourced }],
  });
  expect(fieldValues(updated, interfaceTools.update_interfaces.targets[2].field)).toEqual([
    interfaceId,
  ]);
  expect(fieldValues(updated, interfaceTools.update_interfaces.targets[3].field)).toEqual([
    tableId,
  ]);
  const tables = tableTools.create_custom_tables.input.parse({
    requestId,
    records: [
      {
        name: "References",
        columns: [
          {
            id: crypto.randomUUID(),
            name: "Row",
            type: "record",
            types: ["table_row"],
            targetTableId: tableId,
          },
        ],
      },
    ],
  });
  expect(fieldValues(tables, tableTools.create_custom_tables.targets[1].field)).toEqual([tableId]);
});

test.each([undefined, "ids"])(
  "authoring batches reject mixed intent with returning %s",
  (returning) => {
    const requestId = crypto.randomUUID();
    expect(
      interfaceTools.create_interfaces.input.safeParse({
        requestId,
        returning,
        name: "Single",
        definition,
        records: [{ name: "Batch", definition }],
      }).success,
    ).toBe(false);
    expect(
      interfaceTools.update_interfaces.input.safeParse({
        requestId,
        returning,
        interfaceId: crypto.randomUUID(),
        expectedVersion: 1,
        name: "Single",
        updates: [{ interfaceId: crypto.randomUUID(), expectedVersion: 1, name: "Batch" }],
      }).success,
    ).toBe(false);
    expect(
      tableTools.create_custom_tables.input.safeParse({
        requestId,
        returning,
        name: "Single",
        records: [{ name: "Batch" }],
      }).success,
    ).toBe(false);
  },
);

test.each([undefined, "ids"])(
  "interface batches reject duplicate revisions and empty changes with returning %s",
  (returning) => {
    const requestId = crypto.randomUUID();
    const interfaceId = crypto.randomUUID();
    expect(
      interfaceTools.update_interfaces.input.safeParse({
        requestId,
        returning,
        updates: [{ interfaceId, expectedVersion: 1, name: "First" }],
      }).success,
    ).toBe(true);
    expect(
      interfaceTools.update_interfaces.input.safeParse({
        requestId,
        returning,
        updates: [
          { interfaceId, expectedVersion: 1, name: "First" },
          { interfaceId, expectedVersion: 1, name: "Second" },
        ],
      }).success,
    ).toBe(false);
    expect(
      interfaceTools.update_interfaces.input.safeParse({
        requestId,
        returning,
        interfaceId,
        expectedVersion: 1,
      }).success,
    ).toBe(false);
    expect(
      interfaceTools.update_interfaces.input.safeParse({
        requestId,
        returning,
        updates: [{ interfaceId, expectedVersion: 1 }],
      }).success,
    ).toBe(false);
  },
);

test("shared row patches reject ambiguous intent, duplicate rows and empty edits", () => {
  const requestId = crypto.randomUUID();
  const tableId = crypto.randomUUID();
  const rowId = crypto.randomUUID();
  const fieldId = crypto.randomUUID();
  const base = { requestId, tableId, expectedSchemaVersion: 1 };
  const patch = { rows: [{ rowId, expectedVersion: 1 }], set: { [fieldId]: "Updated" } };
  expect(
    tableTools.update_custom_rows.input.safeParse({
      ...base,
      patch,
      updates: [{ action: "create" }],
    }).success,
  ).toBe(false);
  expect(
    tableTools.update_custom_rows.input.safeParse({
      ...base,
      patch: { ...patch, rows: [...patch.rows, ...patch.rows] },
    }).success,
  ).toBe(false);
  expect(
    tableTools.update_custom_rows.input.safeParse({
      ...base,
      patch: { rows: patch.rows },
    }).success,
  ).toBe(false);
  const parsed = mcpTools.update_custom_rows.input.parse({ ...base, patch });
  expect(fieldValues(parsed, mcpTools.update_custom_rows.targets[4].field)).toEqual([rowId]);
});

test("configuration batches reject duplicate targets and mixed single-table intent", () => {
  const tableId = crypto.randomUUID();
  const update = { tableId, expectedSchemaVersion: 1, name: "Renamed" };
  const requestId = crypto.randomUUID();
  expect(
    tableTools.update_custom_tables.input.safeParse({
      requestId,
      updates: [update, update],
    }).success,
  ).toBe(false);
  expect(
    tableTools.update_custom_tables.input.safeParse({
      requestId,
      ...update,
      updates: [update],
    }).success,
  ).toBe(false);
  const parsed = tableTools.update_custom_tables.input.parse({
    requestId,
    updates: [update],
    returning: "ids",
  });
  expect(fieldValues(parsed, tableTools.update_custom_tables.targets[1].field)).toEqual([tableId]);
});
