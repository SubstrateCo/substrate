import { organizationApps } from "../../../core/apps/schema";
import { AccessDeniedError } from "../../../errors";
import { agentRequests } from "../../../schema";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a row deletion proposal cannot name a row from another readable table", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const named = await x.call(
    "create_table",
    { requestId: crypto.randomUUID(), name: "Named table" },
    turn,
  );
  const other = await x.call(
    "create_table",
    { requestId: crypto.randomUUID(), name: "Other table" },
    turn,
  );
  const created = await x.call(
    "mutate_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: other.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    },
    turn,
  );
  const row = created.rows[0]!;
  expect(
    await rejection(
      x.pending(
        "delete_table_rows",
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
  const remaining = await x.call("query_table_rows", { tableId: other.entityId }, turn);
  expect(remaining.rows.map((item) => item.entityId)).toEqual([row.entityId]);
});
