import { staleProposalError } from "@substrate/contracts/agent-work";

import { organizationApps } from "../../../core/apps/schema";
import { ConflictError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();
const uuid = () => crypto.randomUUID();

test("executable table edits propose, stale approvals fail, and routine actions run directly", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const field = uuid();
  const table = await fixture.call(
    "create_custom_table",
    {
      requestId: uuid(),
      name: "Business actions",
      columns: [{ id: field, name: "Amount", type: "number" }],
    },
    turn,
  );
  const rule = {
    id: uuid(),
    name: "Positive",
    filters: [{ fieldId: field, operator: "gt", value: 0 }],
  };
  const action = { id: uuid(), name: "Reset", ruleId: rule.id, set: { [field]: 0 } };
  const input = {
    requestId: uuid(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    rules: [rule],
    actions: [action],
  };
  const work = await ownerAgentWork(f.db, fixture.owner);
  const pending = await fixture.pending("configure_custom_table", input, turn);
  expect(await fixture.pending("configure_custom_table", input, turn)).toBe(pending);
  expect(
    detail("table", await fixture.call("get_record", { recordId: table.entityId }, turn)).table
      .actions,
  ).toEqual([]);
  const approved = await work.approveProposal(pending);
  expect(approved.result.outcome.status).toBe("executed");
  expect(await rejection(work.approveProposal(pending))).toBeInstanceOf(ConflictError);
  const renamed = await fixture.call(
    "configure_custom_table",
    {
      requestId: uuid(),
      tableId: table.entityId,
      expectedSchemaVersion: 2,
      actions: [{ ...action, name: "Reset amount" }],
    },
    turn,
  );
  expect(renamed.schemaVersion).toBe(3);
  expect(renamed.actions?.[0]!.name).toBe("Reset amount");
  const changed = {
    requestId: uuid(),
    tableId: table.entityId,
    expectedSchemaVersion: 3,
    actions: [{ ...action, set: { [field]: 10 } }],
  };
  const stale = await fixture.pending("configure_custom_table", changed, turn);
  await fixture.call(
    "configure_custom_table",
    {
      requestId: uuid(),
      tableId: table.entityId,
      expectedSchemaVersion: 3,
      description: "Descriptive edit",
    },
    turn,
  );
  expect((await work.approveProposal(stale)).result.outcome).toEqual({
    status: "failed",
    error: staleProposalError,
  });
  const rows = await fixture.call(
    "mutate_custom_rows",
    {
      requestId: uuid(),
      tableId: table.entityId,
      expectedSchemaVersion: 4,
      updates: [{ action: "create", values: { [field]: 1 } }],
    },
    turn,
  );
  const write = {
    requestId: uuid(),
    tableId: table.entityId,
    expectedSchemaVersion: 4,
    updates: [
      {
        action: "apply",
        rowId: rows.records[0]!.recordId,
        expectedVersion: 1,
        actionId: action.id,
      },
    ],
  };
  const applied = await fixture.call("mutate_custom_rows", write, turn);
  expect(applied.records[0]!.detail.values[field]).toBe(0);
  expect(applied.records[0]!.detail.version).toBe(2);
  expect(await fixture.call("mutate_custom_rows", write, turn)).toEqual(applied);
  const removal = await fixture.pending(
    "configure_custom_table",
    {
      requestId: uuid(),
      tableId: table.entityId,
      expectedSchemaVersion: 4,
      actions: [],
    },
    turn,
  );
  expect((await work.approveProposal(removal)).result.outcome.status).toBe("executed");
  expect(
    detail("table", await fixture.call("get_record", { recordId: table.entityId }, turn)).table
      .actions,
  ).toEqual([]);
});
