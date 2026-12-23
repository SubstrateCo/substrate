import { staleProposalError } from "@substrate/contracts/agent-work";

import { organizationApps } from "../../../core/apps/schema";
import { AppDisabledError, ConflictError, ValidationError } from "../../../errors";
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

test("listing a few tables reads all their columns in one statement", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const columns = async (count: number) => {
    const ids: string[] = [];
    for (let index = 0; index < count; index++) {
      const id = crypto.randomUUID();
      ids.push(id);
      await fixture.call(
        "create_table",
        {
          requestId: crypto.randomUUID(),
          name: `Table ${ids.length}`,
          columns: [{ id, name: "Name", type: "text" }],
        },
        turn,
      );
    }
    return ids;
  };
  const first = await columns(1);
  const one = await measureDatabaseWork(() => fixture.call("list_tables", {}, turn));
  const rest = await columns(2);
  const three = await measureDatabaseWork(() => fixture.call("list_tables", {}, turn));
  expect(three.result.items.map((table) => table.columns?.map((column) => column.id))).toEqual(
    [...first, ...rest].map((id) => [id]),
  );
  // BEGIN, identity, apps, budget, the list, the columns of every listed table, COMMIT.
  expect(one.statements).toBeLessThanOrEqual(7);
  expect(three.statements).toBeLessThanOrEqual(one.statements);
  await columns(3);
  const six = await fixture.call("list_tables", {}, turn);
  expect(six.items).toHaveLength(6);
  expect(six.items.every((table) => table.columns === undefined)).toBe(true);
  expect(six.nextCursor).toBeNull();
});

test("row query pages keep filters, sort, selected cells and schema metadata", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const amount = crypto.randomUUID();
  const name = crypto.randomUUID();
  const table = await fixture.call(
    "create_table",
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
  await fixture.call(
    "mutate_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: table.schemaVersion,
      mutations: [1, 2, 3].map((value) => ({
        action: "create",
        values: { [name]: `Amount ${value}`, [amount]: value },
      })),
    },
    turn,
  );
  const input = {
    tableId: table.entityId,
    filters: [{ fieldId: amount, operator: "gt" as const, value: 1 }],
    sort: { fieldId: amount, direction: "desc" as const },
    columnIds: [amount],
    limit: 1,
  };
  const first = await fixture.call("query_table_rows", input, turn);
  expect(Object.keys(first).sort()).toEqual(["items", "nextCursor", "schemaVersion"]);
  expect(first.items).toMatchObject([{ title: "Amount 3", values: { [amount]: 3 } }]);
  expect(first.items[0]!.values).toEqual({ [amount]: 3 });
  expect(first.schemaVersion).toBe(table.schemaVersion);
  expect(first.nextCursor).toEqual(expect.any(String));
  const last = await fixture.call(
    "query_table_rows",
    { ...input, cursor: first.nextCursor! },
    turn,
  );
  expect(last.items).toMatchObject([{ title: "Amount 2", values: { [amount]: 2 } }]);
  expect(last.nextCursor).toBeNull();
  expect(last.schemaVersion).toBe(table.schemaVersion);
});

test("table tools discover formats, write blank rows, patch only supplied cells and replay writes", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const budget = crypto.randomUUID();
  const approved = crypto.randomUUID();
  const assignee = crypto.randomUUID();
  const table = await fixture.call(
    "create_table",
    {
      requestId: crypto.randomUUID(),
      name: "Budget",
      columns: [
        { id: budget, name: "Budget", type: "number", format: "currency", currency: "USD" },
        { id: approved, name: "Approved", type: "checkbox" },
        { id: assignee, name: "Assignee", type: "actor" },
      ],
    },
    turn,
  );
  expect(Object.keys(table).sort()).toEqual([
    "columns",
    "entityId",
    "level",
    "members",
    "name",
    "primaryColumnId",
    "rowCount",
    "schemaVersion",
    "views",
  ]);
  expect(table.columns).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: budget, format: "currency", currency: "USD" }),
    ]),
  );
  const listed = await fixture.call("list_tables", { query: "budg" }, turn);
  expect(Object.keys(listed).sort()).toEqual(["items", "nextCursor"]);
  expect(listed.nextCursor).toBeNull();
  expect(listed.items.map((entry) => entry.columns?.map((column) => column.id))).toEqual([
    [budget, approved, assignee],
  ]);
  expect(await fixture.call("list_tables", { query: "nothing" }, turn)).toEqual({
    items: [],
    nextCursor: null,
  });
  const write = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    mutations: [
      {
        action: "create",
        values: { [budget]: 12.345, [approved]: false, [assignee]: [f.alice] },
      },
    ],
  };
  const created = await fixture.call("mutate_table_rows", write, turn);
  expect(Object.keys(created).sort()).toEqual([
    "deletedRowIds",
    "rows",
    "schemaVersion",
    "tableId",
  ]);
  expect(await fixture.call("mutate_table_rows", write, turn)).toEqual(created);
  const row = created.rows[0]!;
  expect(Object.keys(row).sort()).toEqual([
    "entityId",
    "tableEntityId",
    "title",
    "values",
    "version",
  ]);
  expect(row.values).toEqual({
    [budget]: 12.345,
    [approved]: false,
    [assignee]: [f.alice],
  });
  const changed = await fixture.call(
    "mutate_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [
        {
          action: "update",
          rowId: row.entityId,
          expectedVersion: row.version,
          set: { [approved]: true },
        },
      ],
    },
    turn,
  );
  expect(changed.rows[0]!.values[budget]).toBe(12.345);
  expect(
    await rejection(
      fixture.call(
        "mutate_table_rows",
        {
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: [
            {
              action: "update",
              rowId: row.entityId,
              expectedVersion: row.version,
              set: { [budget]: 500 },
            },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  const read = detail(
    "table_row",
    await fixture.call("get_record", { recordId: row.entityId }, turn),
  );
  expect(read.values[budget]).toBe(12.345);
  expect(read.linked).toMatchObject({ messages: [], records: [] });
  expect(
    detail("table", await fixture.call("get_record", { recordId: table.entityId }, turn)).actors,
  ).not.toContainEqual(expect.objectContaining({ entityId: fixture.agent.actorId, type: "agent" }));
});

test("table deletion waits for owner approval and rejects an intervening edit", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const table = await fixture.call(
    "create_table",
    { requestId: crypto.randomUUID(), name: "Tracker" },
    turn,
  );
  const created = await fixture.call(
    "mutate_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    },
    turn,
  );
  const row = created.rows[0]!;
  const approval = await fixture.pending(
    "delete_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "delete", rowId: row.entityId, expectedVersion: 1 }],
    },
    turn,
  );
  expect(
    (await fixture.call("query_table_rows", { tableId: table.entityId }, turn)).items,
  ).toHaveLength(1);
  await fixture.call(
    "mutate_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "update", rowId: row.entityId, expectedVersion: 1, set: {} }],
    },
    turn,
  );
  const work = await ownerAgentWork(f.db, fixture.owner);
  const approved = await work.approveProposal(approval);
  expect(approved.result.outcome).toEqual({ status: "failed", error: staleProposalError });
  expect(
    detail("table_row", await fixture.call("get_record", { recordId: row.entityId }, turn)).version,
  ).toBe(2);
});

test("disabled Tables blocks fresh calls and write receipt replays", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const input = { requestId: crypto.randomUUID(), name: "Retry" };
  const table = await fixture.call("create_table", input, turn);
  const write = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    mutations: [{ action: "create" }],
  };
  const created = await fixture.call("mutate_table_rows", write, turn);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await rejection(fixture.call("list_tables", {}, turn))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(fixture.call("create_table", input, turn))).toBeInstanceOf(
    AppDisabledError,
  );
  for (const recordId of [table.entityId, created.rows[0]!.entityId])
    expect(await rejection(fixture.call("get_record", { recordId }, turn))).toBeInstanceOf(
      AppDisabledError,
    );
  expect(
    await rejection(fixture.call("query_table_rows", { tableId: table.entityId }, turn)),
  ).toBeInstanceOf(AppDisabledError);
  expect(await rejection(fixture.call("mutate_table_rows", write, turn))).toBeInstanceOf(
    AppDisabledError,
  );
});

test("record cells with the same field ID stay table-scoped and redact targets after access loss", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const fieldId = crypto.randomUUID();
  const firstTarget = await f.forActor(f.alice).projects.create({ name: "First target" });
  const secondTarget = await f.forActor(f.bob).projects.create({ name: "Second target" });
  await f.forActor(f.bob).permissions.grant({
    entityId: secondTarget.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const foreign = await f.forActor(f.outsider, f.orgB).projects.create({ name: "Foreign target" });
  const tables = [];
  for (const name of ["First source", "Second source"])
    tables.push(
      await fixture.call(
        "create_table",
        {
          requestId: crypto.randomUUID(),
          name,
          columns: [{ id: fieldId, name: "Related", type: "record", types: ["project"] }],
        },
        turn,
      ),
    );
  const write = (tableId: string, targetId: string) =>
    fixture.call(
      "mutate_table_rows",
      {
        requestId: crypto.randomUUID(),
        tableId,
        expectedSchemaVersion: 1,
        mutations: [{ action: "create", values: { [fieldId]: [targetId] } }],
      },
      turn,
    );
  const first = (await write(tables[0]!.entityId, firstTarget.entityId)).rows[0]!;
  const second = (await write(tables[1]!.entityId, secondTarget.entityId)).rows[0]!;
  const query = (tableId: string, targetId: string) =>
    fixture.call(
      "query_table_rows",
      {
        tableId,
        filters: [{ fieldId, operator: "any_of", value: [targetId] }],
      },
      turn,
    );
  for (const [table, row, target, other] of [
    [tables[0]!, first, firstTarget, secondTarget],
    [tables[1]!, second, secondTarget, firstTarget],
  ] as const) {
    const page = await query(table.entityId, target.entityId);
    expect(Object.keys(page).sort()).toEqual(["items", "nextCursor", "schemaVersion"]);
    expect(page.items).toEqual([row]);
    expect(page.nextCursor).toBeNull();
    expect(page.schemaVersion).toBe(table.schemaVersion);
    expect(row.values[fieldId]).toEqual([
      { entityType: "project", entityId: target.entityId, title: target.name },
    ]);
    expect((await query(table.entityId, other.entityId)).items).toEqual([]);
  }
  expect(await rejection(write(tables[0]!.entityId, foreign.entityId))).toBeInstanceOf(
    ValidationError,
  );
  await f.forActor(f.bob).permissions.revoke({
    entityId: secondTarget.entityId,
    actorEntityId: f.alice,
  });
  const locked = detail(
    "table_row",
    await fixture.call("get_record", { recordId: second.entityId }, turn),
  );
  expect(locked.values[fieldId]).toEqual([
    { entityType: "project", entityId: secondTarget.entityId, title: null },
  ]);
  const lockedPage = await fixture.call("query_table_rows", { tableId: tables[1]!.entityId }, turn);
  expect(lockedPage.items).toEqual([{ ...second, values: locked.values }]);
  expect(await rejection(write(tables[0]!.entityId, secondTarget.entityId))).toBeInstanceOf(
    ValidationError,
  );
  const remaining = await fixture.call("query_table_rows", { tableId: tables[0]!.entityId }, turn);
  expect(remaining.items).toEqual([first]);
});

test("table tools title rows by the primary column and read record cells as references", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const name = crypto.randomUUID();
  const related = crypto.randomUUID();
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const table = await fixture.call(
    "create_table",
    {
      requestId: crypto.randomUUID(),
      name: "Plans",
      columns: [
        { id: name, name: "Name", type: "text" },
        { id: related, name: "Project", type: "record", types: ["project"] },
      ],
    },
    turn,
  );
  expect(table.primaryColumnId).toBe(name);
  const created = await fixture.call(
    "mutate_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [
        { action: "create", values: { [name]: "Kickoff", [related]: [project.entityId] } },
      ],
    },
    turn,
  );
  const row = created.rows[0]!;
  expect(row.title).toBe("Kickoff");
  expect(row.values[related]).toEqual([
    { entityType: "project", entityId: project.entityId, title: "Launch" },
  ]);
  const found = await fixture.call(
    "query_table_rows",
    {
      tableId: table.entityId,
      filters: [{ fieldId: related, operator: "any_of", value: [project.entityId] }],
    },
    turn,
  );
  expect(found.items.map((item) => item.entityId)).toEqual([row.entityId]);
});
