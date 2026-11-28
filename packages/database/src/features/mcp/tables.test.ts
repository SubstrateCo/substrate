import { staleProposalError } from "@substrate/contracts/agent-work";

import { organizationApps } from "../../core/apps/schema";
import { AppDisabledError, ConflictError } from "../../errors";
import { ownerAgentWork } from "../../testing/agent-work";
import { setupDatabase } from "../../testing/database";
import { mcpFixture } from "../../testing/mcp";
import { rejection } from "../../testing/rejection";
import { dmTurn } from "../../testing/turns";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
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
        values: { [budget]: 12.345, [approved]: false, [assignee]: [fixture.agent.actorId] },
      },
    ],
  };
  const created = await fixture.call("mutate_table_rows", write, turn);
  expect(await fixture.call("mutate_table_rows", write, turn)).toEqual(created);
  const row = created.rows[0]!;
  expect(row.values).toEqual({
    [budget]: 12.345,
    [approved]: false,
    [assignee]: [fixture.agent.actorId],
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
  const read = await fixture.call(
    "get_table_row",
    { tableId: table.entityId, rowId: row.entityId },
    turn,
  );
  expect(read.values[budget]).toBe(12.345);
  expect(read.linked).toMatchObject({ messages: [], records: [] });
  expect((await fixture.call("get_table", { tableId: table.entityId }, turn)).actors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ entityId: fixture.agent.actorId, type: "agent" }),
    ]),
  );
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
    (await fixture.call("get_table_row", { tableId: table.entityId, rowId: row.entityId }, turn))
      .version,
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
