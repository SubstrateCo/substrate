import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { messageEntityReferences } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { agentActions } from "../agent-work/actions";
import { createContextRepository } from "../context/service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test.each([
  ["human", false],
  ["human", true],
  ["agent", false],
  ["agent", true],
] as const)("%s task creation reuses its source read (reply: %s)", async (caller, reply) => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Source" });
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "source" });
  const root = await chat.sendMessage(channel.id, "Source");
  const source = reply ? await chat.sendMessage(channel.id, "Reply", root.id) : root;
  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const identity = { organizationId: f.orgA, userId: "alice" };
  const input = { title: "Task", useSourceThreadAsDiscussion: true };
  const task =
    caller === "human"
      ? await createContextRepository(ctx, identity).createTaskFromMessage({
          ...input,
          projectEntityId: project.entityId,
          messageId: source.id,
          requestId: crypto.randomUUID(),
        })
      : await agentActions(ctx, identity, {
          entityId: f.alice,
          name: "Alice",
          type: "human",
        }).createTask({
          ...input,
          projectId: project.entityId,
          sourceMessageId: source.id,
        });
  expect(task.sourceThreadDiscussion).toBe(true);
  expect(recorded.queries.filter((query) => selectsFrom(query, "messaging_messages"))).toHaveLength(
    reply ? 2 : 1,
  );
  const references = await f.db
    .select()
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, task.entityId));
  expect(references).toHaveLength(2);
  expect(references.map((ref) => [ref.purpose, ref.messageId])).toEqual(
    expect.arrayContaining([
      ["discussion", root.id],
      ["source", source.id],
    ]),
  );
});

test("agent creation outside a caller transaction rolls back a rejected source discussion", async () => {
  await f.verifyEmails();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Source" });
  const chat = f.messaging("alice");
  const dm = await chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const source = await chat.sendMessage(dm.id, "Private source");
  const actions = agentActions(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    { organizationId: f.orgA, userId: "alice" },
    { entityId: f.alice, name: "Alice", type: "human" },
  );
  expect(
    await rejection(
      actions.createTask({
        projectId: project.entityId,
        title: "Must roll back",
        sourceMessageId: source.id,
        useSourceThreadAsDiscussion: true,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await repos.tasks.list(project.entityId)).toEqual([]);
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
});
