import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { approvalPendingResult } from "@substrate/contracts/external-assistants";

import { organizationApps } from "../../../core/apps/schema";
import { ConflictError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import {
  executeExternalTool,
  type ExternalToolArguments,
} from "../../external-assistants/execution/execution";
import { externalAssistant } from "../../external-assistants/inbox/test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("external table retirement waits for approval and retries reuse the proposal", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const assistant = await externalAssistant(f);
  const call = async (name: string, input: ExternalToolArguments) =>
    (
      await executeExternalTool(
        f.db,
        assistant.identity,
        { name, input },
        { serverUrl: "https://api.example.test" },
      )
    ).result;
  const field = crypto.randomUUID();
  const table = mcpTools.create_custom_table.output.parse(
    await call("create_custom_table", {
      requestId: crypto.randomUUID(),
      name: "External retirement",
      primaryColumnId: null,
      columns: [{ id: field, name: "Note", type: "text" }],
    }),
  );
  if (!("entityId" in table)) throw new Error("Expected one table");
  const input = {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    columns: table.columns.map((column) => ({ ...column, retired: true })),
  };
  const pending = approvalPendingResult.parse(await call("configure_custom_table", input));
  expect(await call("configure_custom_table", input)).toEqual(pending);
  const tables = f.forActor(f.alice).tables;
  expect((await tables.get(table.entityId)).schemaVersion).toBe(1);
  expect((await tables.get(table.entityId)).columns[0]!.retired).not.toBe(true);
  const work = await ownerAgentWork(f.db, { userId: "alice", organizationId: f.orgA });
  const approved = await work.approveProposal(pending.requestId);
  expect(approved.result.outcome.status).toBe("executed");
  expect(await rejection(work.approveProposal(pending.requestId))).toBeInstanceOf(ConflictError);
  expect(await call("configure_custom_table", input)).toEqual(pending);
  const retired = await tables.get(table.entityId);
  expect(retired.schemaVersion).toBe(2);
  expect(retired.columns[0]!.retired).toBe(true);
});
