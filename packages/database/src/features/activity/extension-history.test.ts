import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { executionFixture } from "../../testing/agent-work/execution";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { executeExternalTool } from "../external-assistants/execution/execution";
import { externalAssistant } from "../external-assistants/inbox/test-support";
import { provisionExtensionFields } from "../objects/extensions/catalog";
import { patchObjectExtensions } from "../objects/extensions/repository";
import { listActivity } from "./activity";
import { entityActivity } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const owner = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice, userId: "alice" });
const text = (name: string) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name, type: "text" });

test("task history filters both sides of every extension edit against the current project", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Source" });
  const destination = await repos.projects.create({ name: "Destination" });
  const task = await repos.tasks.create({ projectEntityId: source.entityId, title: "Move" });
  const local = text("Project only");
  const shared = text("Shared");
  await provisionExtensionFields(owner(), {
    objectKey: "task",
    owner: `project-task:${source.entityId}`,
    expectedSchemaVersion: 0,
    fields: [local],
  });
  await provisionExtensionFields(owner(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 1,
    fields: [shared],
  });
  const writer = executionFixture(f);
  const { identity } = await writer.agentIdentity();
  const recordId = task.entityId;
  const write = (expectedVersion: number, set: Record<string, string>) =>
    writer.executeAgentTool(
      f.db,
      identity,
      "update_tasks",
      {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId,
            changes: { extensions: { expectedSchemaVersion: 2, expectedVersion, set } },
          },
        ],
      },
      { ...writer.turn, kind: "unattended" },
    );
  await write(0, { [local.id]: "Private one", [shared.id]: "First" });
  await write(1, { [local.id]: "Private two", [shared.id]: "Second" });
  await write(2, { [local.id]: "Private three" });
  const history = () => listActivity(owner(), recordId, { changes: true });
  const localEdit = {
    before: { [local.id]: "Private two" },
    after: { [local.id]: "Private three" },
  };
  expect((await history()).items.map((item) => item.changes)).toContainEqual(localEdit);
  await repos.tasks.move(recordId, source.entityId, destination.entityId, null);
  await repos.permissions.grant({
    entityId: destination.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const reader = executionFixture(f);
  const bob = await reader.agentIdentity("bob", "Reader");
  const turn = { ...reader.turn, kind: "unattended" as const };
  expect(await rejection(f.forActor(f.bob).projects.get(source.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  const { output } = await reader.executeAgentTool(
    f.db,
    bob.identity,
    "list_activity",
    { recordId },
    turn,
  );
  const expected = [
    { before: { [shared.id]: "First" }, after: { [shared.id]: "Second" } },
    { before: { [shared.id]: null }, after: { [shared.id]: "First" } },
  ];
  expect(output.items.flatMap((item) => item.changes ?? [])).toEqual(expected);
  const assistant = await externalAssistant(f, "bob");
  const external = await executeExternalTool(
    f.db,
    assistant.identity,
    { name: "list_activity", input: { recordId } },
    { serverUrl: "https://api.example.test/" },
  );
  expect(external.result).toEqual(output);
  // Retaining membership in both projects does not restore the old field on this task.
  const measured = await measureDatabaseWork(history);
  expect(measured.result.items.flatMap((item) => item.changes ?? [])).toEqual(expected);
  // One access check, one page, at most one catalog query for the entire page.
  expect(measured.statements).toBeLessThanOrEqual(3);
  const human = await f.forActor(f.bob).activity.list(recordId);
  expect(human.items).toHaveLength(output.items.length);
  expect(human.items.every((item) => !Object.hasOwn(item, "changes"))).toBe(true);
  const stored = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, recordId));
  expect(stored.map((event) => event.changes)).toContainEqual(localEdit);
});

test("history omits archived and private record references while retaining scalar changes", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Shared" });
  const archived = await repos.projects.create({ name: "Archived" });
  const hidden = await repos.projects.create({ name: "Private" });
  const field = text("Region");
  const reference = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related",
    type: "record",
    types: ["project"],
  });
  await provisionExtensionFields(owner(), {
    objectKey: "project",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [field, reference],
  });
  for (const [expectedVersion, target] of [archived, hidden].entries()) {
    await patchObjectExtensions(owner(), {
      objectKey: "project",
      entityId: source.entityId,
      expectedSchemaVersion: 1,
      expectedVersion,
      set: { [field.id]: expectedVersion ? "West" : "East", [reference.id]: [target.entityId] },
    });
  }
  for (const project of [source, archived])
    await repos.permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.bob,
      level: "view",
    });
  await repos.projects.archive(archived.entityId);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob });
  const page = await listActivity(ctx, source.entityId, { changes: true });
  const edits = page.items.filter((item) => item.action === "updated");
  expect(edits.map((item) => item.changes)).toEqual([
    { before: { [field.id]: "East" }, after: { [field.id]: "West" } },
    { before: { [field.id]: null }, after: { [field.id]: "East" } },
  ]);
});
