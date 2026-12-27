import { staleProposalError } from "@substrate/contracts/agent-work";
import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { agentRequests } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { runWorkflow } from "../workflow";
import { checkProposalAccess } from "./proposals";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a custom row deletion proposal cannot name a row from another readable table", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const tables = (await f.forSession("alice")).tables;
  const create = async (name: string) =>
    (await tables.create(createTable.parse({ requestId: crypto.randomUUID(), name }))).result;
  const named = await create("Named table");
  const other = await create("Other table");
  const { result: created } = await tables.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: other.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    }),
  );
  const row = created.rows[0]!;
  expect(
    await rejection(
      x.pending(
        "delete_custom_rows",
        {
          requestId: crypto.randomUUID(),
          tableId: named.entityId,
          expectedSchemaVersion: 1,
          mutations: [{ action: "delete", rowId: row.entityId, expectedVersion: row.version }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  expect(await tables.getRow(other.entityId, row.entityId)).toMatchObject({
    entityId: row.entityId,
  });
});

test("custom row deletion prechecks validate all rows in one membership read without hydration", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const tables = (await f.forSession("alice")).tables;
  const { result: table } = await tables.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Rows" }),
  );
  const { result: created } = await tables.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: Array.from({ length: 5 }, () => ({ action: "create" })),
    }),
  );
  const identity = { userId: "alice", organizationId: f.orgA };
  for (const count of [1, 5]) {
    const tracked = recordQueries();
    const rows = created.rows.slice(0, count);
    const basis = await runWorkflow(
      checkProposalAccess(
        new RepositoryContext(tracked.db, { ...identity, actorEntityId: f.alice }),
        identity,
        {
          tool: "delete_custom_rows",
          input: {
            tableId: table.entityId,
            expectedSchemaVersion: 1,
            mutations: rows.map((row) => ({
              action: "delete",
              rowId: row.entityId,
              expectedVersion: row.version,
            })),
          },
        },
        null,
        null,
      ),
    );
    expect(Object.keys(basis.entities).sort()).toEqual(
      [table.entityId, ...rows.map((row) => row.entityId)].sort(),
    );
    expect(tracked.queries.filter((query) => selectsFrom(query, "table_rows"))).toHaveLength(1);
    expect(tracked.queries.filter((query) => selectsFrom(query, "table_columns"))).toHaveLength(0);
    expect(tracked.queries.filter((query) => selectsFrom(query, "table_row_actors"))).toHaveLength(
      0,
    );
  }
});

test("a custom row changed after proposal makes the whole deletion stale", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const x = await mcpFixture(f);
  const tables = (await f.forSession("alice")).tables;
  const columnId = crypto.randomUUID();
  const { result: table } = await tables.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Rows",
      columns: [{ id: columnId, name: "Name", type: "text" }],
    }),
  );
  const { result: created } = await tables.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }, { action: "create" }],
    }),
  );
  const proposalId = await x.pending(
    "delete_custom_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: created.rows.map((row) => ({
        action: "delete",
        rowId: row.entityId,
        expectedVersion: row.version,
      })),
    },
    dmTurn(x.dm.id),
  );
  const changed = created.rows[1]!;
  await tables.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [
        {
          action: "update",
          rowId: changed.entityId,
          expectedVersion: changed.version,
          set: { [columnId]: "Changed" },
        },
      ],
    }),
  );
  const work = await ownerAgentWork(f.db, x.owner);
  expect((await work.approveProposal(proposalId)).result.outcome).toEqual({
    status: "failed",
    error: staleProposalError,
  });
  for (const row of created.rows)
    expect(await tables.getRow(table.entityId, row.entityId)).toMatchObject({
      entityId: row.entityId,
    });
});
