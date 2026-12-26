import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { AccessDeniedError } from "../../../errors";
import { agentRequests } from "../../../schema";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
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
