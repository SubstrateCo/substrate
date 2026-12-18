import { staleProposalError } from "@substrate/contracts/agent-work";

import { organizationApps } from "../../../core/apps/schema";
import { AppDisabledError, ConflictError } from "../../../errors";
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
  expect(three.result.tables.map((table) => table.columns?.map((column) => column.id))).toEqual(
    [...first, ...rest].map((id) => [id]),
  );
  // BEGIN, identity, apps, budget, the list, the columns of every listed table, COMMIT.
  expect(one.statements).toBeLessThanOrEqual(7);
  expect(three.statements).toBeLessThanOrEqual(one.statements);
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
  expect(table.columns).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: budget, format: "currency", currency: "USD" }),
    ]),
  );
  const listed = await fixture.call("list_tables", { query: "budg" }, turn);
  expect(listed.tables.map((entry) => entry.columns?.map((column) => column.id))).toEqual([
    [budget, approved, assignee],
  ]);
  expect((await fixture.call("list_tables", { query: "nothing" }, turn)).tables).toEqual([]);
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
  expect(await fixture.call("mutate_table_rows", write, turn)).toEqual(created);
  const row = created.rows[0]!;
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
    (await fixture.call("query_table_rows", { tableId: table.entityId }, turn)).rows,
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
  await fixture.call("create_table", input, turn);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await rejection(fixture.call("list_tables", {}, turn))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(fixture.call("create_table", input, turn))).toBeInstanceOf(
    AppDisabledError,
  );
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
  expect(found.rows.map((item) => item.entityId)).toEqual([row.entityId]);
});
