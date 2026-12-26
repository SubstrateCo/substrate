import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { ValidationError } from "../../../errors";
import { agentRequests, entities } from "../../../schema";
import { agentWorkFixture } from "../../../testing/agent-work/agent-work";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function proposals() {
  const fixture = await agentWorkFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const propose = (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    fixture.propose(tool, { requestId: crypto.randomUUID(), ...input }, turn);
  return { ...fixture, propose };
}

const deletedAt = async (entityId: string) =>
  (
    await f.db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(eq(entities.entityId, entityId))
  )[0]!.deletedAt;

test("a proposed deletion rejects IDs that do not match its record type", async () => {
  const { propose } = await proposals();
  const ada = await f.forActor(f.alice).contacts.create({ displayName: "Ada Park" });
  const error = await rejection(
    propose("delete_records", { recordType: "task", recordIds: [ada.entityId] }),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe("Every record ID must be a task.");
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  expect(await deletedAt(ada.entityId)).toBeNull();
});
