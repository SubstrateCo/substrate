import { staleProposalError } from "@substrate/contracts/agent-work";

import { organizationApps } from "../../../core/apps/schema";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
});

test("custom table creation batches replay once and roll back invalid later definitions", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const input = {
    requestId: crypto.randomUUID(),
    records: ["Batch first", "Batch second"].map((name) => ({ name })),
  };
  const created = await fixture.call("create_custom_tables", input, turn);
  expect("entityId" in created).toBe(false);
  expect(
    created.records!.map(({ detail: table }) => ({
      name: table.name,
      schemaVersion: table.schemaVersion,
    })),
  ).toEqual([
    { name: "Batch first", schemaVersion: 1 },
    { name: "Batch second", schemaVersion: 1 },
  ]);
  expect(await fixture.call("create_custom_tables", input, turn)).toEqual(created);
  expect((await fixture.call("list_custom_tables", {}, turn)).items).toHaveLength(2);
  expect(
    await rejection(
      fixture.call(
        "create_custom_tables",
        {
          ...input,
          records: [{ name: "Changed intent" }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      fixture.call(
        "create_custom_tables",
        {
          requestId: crypto.randomUUID(),
          records: [
            { name: "Must roll back" },
            { name: "Invalid title column", primaryColumnId: crypto.randomUUID() },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    (await fixture.call("list_custom_tables", {}, turn)).items.map((table) => table.name),
  ).toEqual(["Batch first", "Batch second"]);
});

test("compact table creation skips final detail reads and returns usable schema receipts", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const full = await measureDatabaseWork(() =>
    fixture.call("create_custom_tables", { requestId: crypto.randomUUID(), name: "Full" }, turn),
  );
  const input = { requestId: crypto.randomUUID(), name: "Compact", returning: "ids" } as const;
  const compact = await measureDatabaseWork(() =>
    fixture.call("create_custom_tables", input, turn),
  );
  expect(compact.result).toEqual({
    records: [],
    recordIds: [expect.any(String)],
    versions: [{ recordId: compact.result.recordIds![0]!, schemaVersion: 1 }],
  });
  expect(compact.statements).toBeLessThan(full.statements);
  expect(await fixture.call("create_custom_tables", input, turn)).toEqual(compact.result);
  const rows = await fixture.call(
    "update_custom_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: compact.result.recordIds![0]!,
      expectedSchemaVersion: compact.result.versions![0]!.schemaVersion,
      updates: [{ action: "create" }],
      returning: "ids",
    },
    turn,
  );
  expect(rows.records).toEqual([]);
  expect(rows.versions).toEqual([{ recordId: rows.recordIds![0]!, version: 1 }]);
  const row = detail(
    "table_row",
    await fixture.call("get_records", { recordId: rows.recordIds![0]! }, turn),
  );
  expect(row.version).toBe(1);
});

test("table configuration batches reject stale schemas without partial changes", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const created = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      records: [
        { name: "First", description: "Keep" },
        { name: "Second", description: "Keep" },
      ],
    },
    turn,
  );
  const updates = created.records.map(({ recordId }) => ({
    tableId: recordId,
    expectedSchemaVersion: 1,
    name: "Changed",
  }));
  const input = { requestId: crypto.randomUUID(), updates, returning: "ids" } as const;
  const result = await fixture.call("update_custom_tables", input, turn);
  expect(result).toEqual({
    records: [],
    recordIds: created.records.map((record) => record.recordId),
    versions: created.records.map(({ recordId }) => ({ recordId, schemaVersion: 2 })),
  });
  expect(await fixture.call("update_custom_tables", input, turn)).toEqual(result);
  expect(
    await rejection(
      fixture.call(
        "update_custom_tables",
        {
          requestId: crypto.randomUUID(),
          updates: updates.map((item, index) => ({
            ...item,
            expectedSchemaVersion: index === 0 ? 2 : 1,
            name: "Must not persist",
          })),
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      fixture.call(
        "update_custom_tables",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { ...updates[0]!, expectedSchemaVersion: 2, name: "Must roll back" },
            {
              ...updates[1]!,
              expectedSchemaVersion: 2,
              primaryColumnId: crypto.randomUUID(),
            },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  for (const { recordId } of created.records) {
    const saved = detail("table", await fixture.call("get_records", { recordId }, turn)).table;
    expect(saved).toMatchObject({ name: "Changed", description: "Keep", schemaVersion: 2 });
  }
});

test("a shared row patch preserves other cells and rejects a stale row atomically", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const title = crypto.randomUUID();
  const note = crypto.randomUUID();
  const table = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "Shared patch",
      columns: [
        { id: title, name: "Title", type: "text" },
        { id: note, name: "Note", type: "text" },
      ],
    },
    turn,
  );
  const created = await fixture.call(
    "update_custom_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      updates: ["First", "Second"].map((value) => ({
        action: "create",
        values: { [title]: value, [note]: "Keep" },
      })),
    },
    turn,
  );
  const input = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    patch: {
      rows: created.records.map(({ detail: row }) => ({
        rowId: row.entityId,
        expectedVersion: row.version,
      })),
      set: { [note]: "Changed" },
    },
  };
  const changed = await fixture.call("update_custom_rows", input, turn);
  expect(
    changed.records.map(({ detail: row }) => ({ version: row.version, values: row.values })),
  ).toEqual(
    ["First", "Second"].map((value) => ({
      version: 2,
      values: { [title]: value, [note]: "Changed" },
    })),
  );
  expect(await fixture.call("update_custom_rows", input, turn)).toEqual(changed);
  expect(
    await rejection(
      fixture.call(
        "update_custom_rows",
        {
          ...input,
          requestId: crypto.randomUUID(),
          patch: {
            rows: changed.records.map(({ detail: row }, index) => ({
              rowId: row.entityId,
              expectedVersion: index === 0 ? 2 : 1,
            })),
            clear: [note],
          },
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  const after = await fixture.call("list_custom_rows", { tableId: table.entityId }, turn);
  expect(after.items.map((row) => row.values[note])).toEqual(["Changed", "Changed"]);
});

test("custom table results retain archive state and archive_records changes it", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const table = await fixture.call(
    "create_custom_tables",
    { requestId: crypto.randomUUID(), name: "Archive state" },
    turn,
  );
  expect(table.archived).toBe(false);
  for (const archived of [true, false]) {
    await fixture.call(
      "archive_records",
      { requestId: crypto.randomUUID(), recordIds: [table.entityId], archived },
      turn,
    );
    const listed = await fixture.call("list_custom_tables", { query: "Archive state" }, turn);
    expect(listed.items).toMatchObject([{ entityId: table.entityId, archived }]);
    const read = detail(
      "table",
      await fixture.call("get_records", { recordId: table.entityId }, turn),
    );
    expect(read.table.archived).toBe(archived);
  }
});

test("column retirement proposals replay once and an intervening schema edit makes approval stale", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const field = crypto.randomUUID();
  const table = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "Retirement",
      primaryColumnId: null,
      columns: [{ id: field, name: "Note", type: "text" }],
    },
    turn,
  );
  const input = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    columns: table.columns.map((column) => ({ ...column, retired: true })),
  };
  const approval = await fixture.pending("update_custom_tables", input, turn);
  expect(await fixture.pending("update_custom_tables", input, turn)).toBe(approval);
  const before = detail(
    "table",
    await fixture.call("get_records", { recordId: table.entityId }, turn),
  );
  expect(before.table.schemaVersion).toBe(1);
  expect(before.table.columns[0]!.retired).not.toBe(true);
  const changed = await fixture.call(
    "update_custom_tables",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      name: "Renamed",
    },
    turn,
  );
  expect(changed.name).toBe("Renamed");
  expect(changed.schemaVersion).toBe(2);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const stale = await work.approveProposal(approval);
  expect(stale.result.outcome).toEqual({ status: "failed", error: staleProposalError });
  const next = { ...input, requestId: crypto.randomUUID(), expectedSchemaVersion: 2 };
  const accepted = await fixture.pending("update_custom_tables", next, turn);
  const executed = await work.approveProposal(accepted);
  expect(executed.result.outcome.status).toBe("executed");
  expect(await rejection(work.approveProposal(accepted))).toBeInstanceOf(ConflictError);
  const retired = detail(
    "table",
    await fixture.call("get_records", { recordId: table.entityId }, turn),
  ).table;
  expect(retired.schemaVersion).toBe(3);
  expect(retired.columns[0]!.retired).toBe(true);
  expect(await fixture.pending("update_custom_tables", next, turn)).toBe(accepted);
  expect(
    detail("table", await fixture.call("get_records", { recordId: table.entityId }, turn)).table
      .schemaVersion,
  ).toBe(3);
});

test("listing up to five custom tables reads columns in one statement", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const columns: string[] = [];
  const create = async () => {
    const id = crypto.randomUUID();
    columns.push(id);
    await fixture.call(
      "create_custom_tables",
      {
        requestId: crypto.randomUUID(),
        name: `Table ${columns.length}`,
        columns: [{ id, name: "Name", type: "text" }],
      },
      turn,
    );
  };
  await create();
  const one = await measureDatabaseWork(() => fixture.call("list_custom_tables", {}, turn));
  await create();
  await create();
  const three = await measureDatabaseWork(() => fixture.call("list_custom_tables", {}, turn));
  expect(three.result.items.map((table) => table.columns?.map((column) => column.id))).toEqual(
    columns.map((id) => [id]),
  );
  expect(three.statements).toBeLessThanOrEqual(one.statements);
  await create();
  await create();
  const five = await measureDatabaseWork(() => fixture.call("list_custom_tables", {}, turn));
  expect(five.result.items.map((table) => table.columns?.map((column) => column.id))).toEqual(
    columns.map((id) => [id]),
  );
  expect(five.statements).toBeLessThanOrEqual(one.statements);
  await create();
  const six = await fixture.call("list_custom_tables", {}, turn);
  expect(six.items).toHaveLength(6);
  expect(six.items.every((table) => table.columns === undefined)).toBe(true);
  expect(six.nextCursor).toBeNull();
});

test("custom rows preserve sparse edits, page queries and reject stale versions", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const name = crypto.randomUUID();
  const amount = crypto.randomUUID();
  const table = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "Amounts",
      columns: [
        { id: name, name: "Name", type: "text" },
        { id: amount, name: "Amount", type: "number" },
      ],
    },
    turn,
  );
  const write = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    updates: [1, 2, 3].map((value) => ({
      action: "create",
      values: { [name]: `Amount ${value}`, [amount]: value },
    })),
  };
  const created = await fixture.call("update_custom_rows", write, turn);
  expect(await fixture.call("update_custom_rows", write, turn)).toEqual(created);
  const input = {
    tableId: table.entityId,
    filters: [{ fieldId: amount, operator: "gt" as const, value: 1 }],
    sort: { fieldId: amount, direction: "desc" as const },
    columnIds: [amount],
    limit: 1,
  };
  const first = await fixture.call("list_custom_rows", input, turn);
  expect(first.items).toMatchObject([{ title: "Amount 3", values: { [amount]: 3 } }]);
  expect(first.items[0]!.values).toEqual({ [amount]: 3 });
  expect(first.schemaVersion).toBe(1);
  expect(first.nextCursor).toEqual(expect.any(String));
  const last = await fixture.call(
    "list_custom_rows",
    { ...input, cursor: first.nextCursor! },
    turn,
  );
  expect(last.items).toMatchObject([{ title: "Amount 2", values: { [amount]: 2 } }]);
  expect(last.nextCursor).toBeNull();
  const row = created.records[0]!.detail;
  const update = {
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    updates: [{ action: "update", rowId: row.entityId, expectedVersion: 1, set: { [amount]: 9 } }],
  };
  const changed = await fixture.call(
    "update_custom_rows",
    { ...update, requestId: crypto.randomUUID() },
    turn,
  );
  expect(changed.records[0]!.detail.values).toEqual({ [name]: "Amount 1", [amount]: 9 });
  expect(
    await rejection(
      fixture.call("update_custom_rows", { ...update, requestId: crypto.randomUUID() }, turn),
    ),
  ).toBeInstanceOf(ConflictError);
  const read = detail(
    "table_row",
    await fixture.call("get_records", { recordId: row.entityId }, turn),
  );
  expect(read.values).toEqual(changed.records[0]!.detail.values);
  expect(read.linked).toMatchObject({ messages: [], records: [] });
});

test("custom row deletion waits for approval and rejects an intervening edit", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const table = await fixture.call(
    "create_custom_tables",
    { requestId: crypto.randomUUID(), name: "Tracker" },
    turn,
  );
  const created = await fixture.call(
    "update_custom_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      updates: [{ action: "create" }],
    },
    turn,
  );
  const row = created.records[0]!.detail;
  const approval = await fixture.pending(
    "delete_custom_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      updates: [{ action: "delete", rowId: row.entityId, expectedVersion: 1 }],
    },
    turn,
  );
  expect(
    (await fixture.call("list_custom_rows", { tableId: table.entityId }, turn)).items,
  ).toHaveLength(1);
  await fixture.call(
    "update_custom_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      updates: [{ action: "update", rowId: row.entityId, expectedVersion: 1, set: {} }],
    },
    turn,
  );
  const work = await ownerAgentWork(f.db, fixture.owner);
  const approved = await work.approveProposal(approval);
  expect(approved.result.outcome).toEqual({ status: "failed", error: staleProposalError });
  expect(
    detail("table_row", await fixture.call("get_records", { recordId: row.entityId }, turn))
      .version,
  ).toBe(2);
});

test("disabled Tables blocks fresh calls and write receipt replays", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const input = { requestId: crypto.randomUUID(), name: "Retry" };
  const table = await fixture.call("create_custom_tables", input, turn);
  const write = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    updates: [{ action: "create" }],
  };
  const created = await fixture.call("update_custom_rows", write, turn);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await rejection(fixture.call("list_custom_tables", {}, turn))).toBeInstanceOf(
    AppDisabledError,
  );
  expect(await rejection(fixture.call("create_custom_tables", input, turn))).toBeInstanceOf(
    AppDisabledError,
  );
  expect(await rejection(fixture.call("update_custom_rows", write, turn))).toBeInstanceOf(
    AppDisabledError,
  );
  for (const recordId of [table.entityId, created.records[0]!.recordId])
    expect(await rejection(fixture.call("get_records", { recordId }, turn))).toBeInstanceOf(
      AppDisabledError,
    );
});

test("custom row reference writes reject inaccessible records and redact lost targets", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const fieldId = crypto.randomUUID();
  const target = await f.forActor(f.bob).projects.create({ name: "Target" });
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: target.entityId, actorEntityId: f.alice, level: "view" });
  const table = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "References",
      columns: [{ id: fieldId, name: "Related", type: "record", types: ["project"] }],
    },
    turn,
  );
  const write = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    updates: [{ action: "create", values: { [fieldId]: [target.entityId] } }],
  };
  const row = (await fixture.call("update_custom_rows", write, turn)).records[0]!.detail;
  expect(row.values[fieldId]).toEqual([
    { entityType: "project", entityId: target.entityId, title: "Target" },
  ]);
  const noteWrite = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    patch: {
      rows: [{ rowId: row.entityId, expectedVersion: row.version }],
      referenceNotes: [{ fieldId, entityId: target.entityId, note: "Private reference note" }],
    },
  };
  const noted = await fixture.call("update_custom_rows", noteWrite, turn);
  expect(noted.records[0]!.detail.values[fieldId]).toEqual([
    {
      entityType: "project",
      entityId: target.entityId,
      title: "Target",
      note: "Private reference note",
    },
  ]);
  expect(await fixture.call("update_custom_rows", noteWrite, turn)).toEqual(noted);
  await f.forActor(f.bob).permissions.revoke({ entityId: target.entityId, actorEntityId: f.alice });
  const locked = detail(
    "table_row",
    await fixture.call("get_records", { recordId: row.entityId }, turn),
  );
  expect(locked.values[fieldId]).toEqual([
    { entityType: "project", entityId: target.entityId, title: null },
  ]);
  expect(await rejection(fixture.call("update_custom_rows", write, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(fixture.call("update_custom_rows", noteWrite, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      fixture.call(
        "update_custom_rows",
        {
          ...noteWrite,
          requestId: crypto.randomUUID(),
          patch: {
            ...noteWrite.patch,
            rows: [{ ...noteWrite.patch.rows[0]!, expectedVersion: 2 }],
          },
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      fixture.call("update_custom_rows", { ...write, requestId: crypto.randomUUID() }, turn),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("custom table tools preserve exact row targets and render read-only lookup cells", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const title = crypto.randomUUID();
  const reference = crypto.randomUUID();
  const lookup = crypto.randomUUID();
  const note = crypto.randomUUID();
  const target = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "Customers",
      columns: [{ id: title, name: "Name", type: "text" }],
    },
    turn,
  );
  const targetRow = (
    await fixture.call(
      "update_custom_rows",
      {
        requestId: crypto.randomUUID(),
        tableId: target.entityId,
        expectedSchemaVersion: 1,
        updates: [{ action: "create", values: { [title]: "Acme" } }],
      },
      turn,
    )
  ).records[0]!.detail;
  const source = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "Orders",
      primaryColumnId: null,
      columns: [
        {
          id: reference,
          name: "Customer",
          type: "record",
          types: ["table_row"],
          targetTableId: target.entityId,
        },
        {
          id: lookup,
          name: "Customer name",
          type: "lookup",
          referenceFieldId: reference,
          targetFieldId: title,
        },
        { id: note, name: "Note", type: "text" },
      ],
    },
    turn,
  );
  expect(source.columns).toContainEqual(
    expect.objectContaining({ id: reference, targetTableId: target.entityId }),
  );
  const write = {
    tableId: source.entityId,
    expectedSchemaVersion: 1,
    updates: [{ action: "create", values: { [reference]: [targetRow.entityId] } }],
  };
  const row = (
    await fixture.call("update_custom_rows", { ...write, requestId: crypto.randomUUID() }, turn)
  ).records[0]!.detail;
  expect(row.values[lookup]).toBe("Acme");
  const query = await fixture.call("list_custom_rows", { tableId: source.entityId }, turn);
  expect(query.items[0]!.values[lookup]).toBe("Acme");
  for (const values of [{ [lookup]: "Forged" }, { [reference]: [row.entityId] }])
    expect(
      await rejection(
        fixture.call(
          "update_custom_rows",
          { ...write, requestId: crypto.randomUUID(), updates: [{ action: "create", values }] },
          turn,
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  const approval = await fixture.pending(
    "update_custom_tables",
    {
      requestId: crypto.randomUUID(),
      tableId: source.entityId,
      expectedSchemaVersion: 1,
      columns: source.columns.map((column) =>
        column.id === note ? { ...column, retired: true } : column,
      ),
    },
    turn,
  );
  const work = await ownerAgentWork(f.db, fixture.owner);
  const approved = await work.approveProposal(approval);
  expect(approved.result.outcome.status).toBe("executed");
  const retired = detail(
    "table",
    await fixture.call("get_records", { recordId: source.entityId }, turn),
  ).table;
  expect(retired.columns).toContainEqual(expect.objectContaining({ id: note, retired: true }));
  expect(
    await rejection(
      fixture.call(
        "update_custom_rows",
        {
          ...write,
          requestId: crypto.randomUUID(),
          expectedSchemaVersion: retired.schemaVersion,
          updates: [{ action: "create", values: { [note]: "Retired" } }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});
