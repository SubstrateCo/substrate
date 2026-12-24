import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { requestFingerprint } from "../../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import {
  entityGrants,
  idempotentRequests,
  workspaceTasks,
  entityActivity,
  notifications,
} from "../../../schema";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { messagingParticipants } from "../../messaging/schema";
import { messageEntityReferences } from "../schema";
import { createContextService } from "../service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = f.context;

const setup = () => contextConversation(f);

test("reference hints name the message to its conversation and the work to its readers", async () => {
  const { repos, project, conversation, reply } = await setup();
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Linked" });
  const alice = await f.forSession("alice");
  const pages = {
    audience: realtimeKeys.conversation(conversation.id),
    domain: "context" as const,
    messageId: reply.id,
  };
  const related: RealtimeHint = {
    audience: realtimeKeys.entity(f.orgA, task.entityId),
    domain: "records" as const,
    entityType: "task",
    entityId: task.entityId,
    location: project.entityId,
    aspects: ["related", "activity"],
  };
  for (const change of [
    await alice.context.attach(reply.id, task.entityId),
    await alice.context.detach(reply.id, task.entityId),
  ]) {
    expect(change.hints).toContainEqual(pages);
    expect(change.hints).toContainEqual(related);
    expect(change.hints.filter((hint) => hint.audience[0] === "organization")).toEqual([]);
  }
});

test("source creation is atomic, concurrent-idempotent, and preserves the exact reply without granting access", async () => {
  const { project, reply, root } = await setup();
  const before = await f.db.select().from(entityGrants);
  const input = {
    requestId: crypto.randomUUID(),
    messageId: reply.id,
    projectEntityId: project.entityId,
    title: "Ship request",
    status: "in_review" as const,
  };
  const [a, b] = await Promise.all([
    context().createTaskFromMessage(input),
    context().createTaskFromMessage(input),
  ]);
  expect(a.entityId).toBe(b.entityId);
  expect(a.description).toBe("");
  expect(a.status).toBe("in_review");
  expect((await context().related(a.entityId)).messages!.items).toMatchObject([
    { messageId: reply.id, threadId: root.id, purpose: "source" },
  ]);
  expect((await context().messagePage([reply.id]))[0]!.links).toMatchObject([
    { entityId: a.entityId, title: "Ship request", status: "in_review", statusName: "In review" },
  ]);
  expect(await f.db.select().from(entityGrants)).toEqual(before);
  const requests = await f.db.select().from(idempotentRequests);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.fingerprint).toBe(
    requestFingerprint({
      messageId: input.messageId,
      projectEntityId: input.projectEntityId,
      title: input.title,
      description: "",
      status: input.status,
      priority: "none",
      assigneeActorEntityId: null,
      dueDate: null,
      parentTaskEntityId: null,
    }),
  );
  expect(
    await rejection(context().createTaskFromMessage({ ...input, title: "Different" })),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(context().createTaskFromMessage({ ...input, status: "completed" })),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      context().createTaskFromMessage({
        ...input,
        variant: { variantId: crypto.randomUUID(), expectedRevision: 1, expectedVersion: 0 },
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      context().createTaskFromMessage({
        ...input,
        variantExtensions: {
          expectedSchemaVersion: 1,
          expectedVersion: 0,
          set: { [crypto.randomUUID()]: "Changed retry" },
        },
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  const { db, queries } = recordQueries();
  await createContextService(db, { userId: "alice", organizationId: f.orgA }).createTaskFromMessage(
    { ...input, requestId: crypto.randomUUID() },
  );
  expect(queries.length).toBeLessThanOrEqual(10);
});

test("both endpoints are required, membership revocation hides context, and linking never shares", async () => {
  const { project, reply, repos, chat, conversation } = await setup();
  const task = await context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: reply.id,
    projectEntityId: project.entityId,
    title: "Private work",
  });
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect((await context("bob").related(task.entityId)).messages!.items).toEqual([]);
  expect(await rejection(context("bob").messagePage([reply.id]))).toBeInstanceOf(AccessDeniedError);
  await chat.addMembers(conversation.id, ["bob@example.com", "outside@example.com"]);
  expect((await context("bob").related(task.entityId)).messages!.items).toHaveLength(1);
  expect((await context("outsider", f.orgB).messagePage([reply.id]))[0]!.links).toEqual([]);
  expect(
    await rejection(context("outsider", f.orgB).attach(reply.id, task.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db.delete(messagingParticipants).where(eq(messagingParticipants.actorEntityId, f.bob));
  expect((await context("bob").related(task.entityId)).messages!.items).toEqual([]);
  await repos.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await context("bob").search({ query: "Private", kind: "task" })).toEqual([]);
});

test("source provenance survives explicit unlinking and caller rollback removes all new work", async () => {
  const { project, reply } = await setup();
  const task = await context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: reply.id,
    projectEntityId: project.entityId,
    title: "Work",
  });
  await context().attach(reply.id, task.entityId);
  expect((await context().messagePage([reply.id]))[0]!.links).toHaveLength(2);
  await context().detach(reply.id, task.entityId);
  expect((await context().messagePage([reply.id]))[0]!.links).toMatchObject([
    { purpose: "source" },
  ]);
  expect(
    await rejection(
      f.db.transaction(async (tx) => {
        await createContextService(tx, {
          userId: "alice",
          organizationId: f.orgA,
        }).createTaskFromMessage({
          requestId: crypto.randomUUID(),
          messageId: reply.id,
          projectEntityId: project.entityId,
          title: "Rollback",
        });
        throw new Error("abort");
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("abort") });
  expect((await f.forActor(f.alice).tasks.list(project.entityId)).map((t) => t.title)).toEqual([
    "Work",
  ]);
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(1);
});

test("source creation rejects task viewers and foreign or unsupported references without partial writes", async () => {
  const { project, reply, repos, conversation, chat } = await setup();
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await chat.addMembers(conversation.id, ["bob@example.com"]);
  expect(
    await rejection(
      context("bob").createTaskFromMessage({
        requestId: crypto.randomUUID(),
        messageId: reply.id,
        projectEntityId: project.entityId,
        title: "Forbidden",
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const person = f.alice;
  expect(await rejection(context().attach(reply.id, person))).toBeInstanceOf(AccessDeniedError);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  expect(await f.db.select().from(workspaceTasks(f.orgA))).toEqual([]);
  expect(
    await f.db.select().from(entityActivity).where(eq(entityActivity.entityType, "task")),
  ).toEqual([]);
  expect(await f.db.select().from(notifications)).toMatchObject([
    { kind: "access_granted", entityId: project.entityId },
  ]);
  expect(
    await rejection(
      f.db
        .insert(messageEntityReferences)
        .values({
          organizationId: f.orgA,
          conversationId: conversation.id,
          messageId: reply.id,
          entityId: contact.entityId,
          entityType: "task",
          purpose: "association",
          createdByActorEntityId: f.alice,
        })
        .execute(),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
});

test("a link on archived work reports no removal, matching the detach that refuses it", async () => {
  const { project, repos, reply } = await setup();
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Linked" });
  await context().attach(reply.id, task.entityId);
  expect((await context().messagePage([reply.id]))[0]!.links).toMatchObject([
    { entityId: task.entityId, purpose: "association", canRemove: true },
  ]);
  await repos.projects.archive(project.entityId);
  expect((await context().messagePage([reply.id]))[0]!.links).toMatchObject([
    { entityId: task.entityId, purpose: "association", canRemove: false },
  ]);
  expect(await rejection(context().detach(reply.id, task.entityId))).toBeInstanceOf(
    ValidationError,
  );
});

test("mention and explicit relationships remain independent and target rename and deletion are respected", async () => {
  const { project, repos, chat, conversation } = await setup();
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Before" });
  const sent = await chat.sendMessage(
    conversation.id,
    `Please review @[task:${task.entityId}] @[task:${task.entityId}]`,
  );
  await context().attach(sent.id, task.entityId);
  expect(
    (await context().messagePage([sent.id]))[0]!.links.map((item) => item.purpose).sort(),
  ).toEqual(["association", "mention"]);
  await context().detach(sent.id, task.entityId);
  await repos.tasks.update(task.entityId, { title: "After" });
  expect((await context().messagePage([sent.id]))[0]!.links).toMatchObject([
    { purpose: "mention", title: "After" },
  ]);
  await repos.entities.softDelete(task.entityId);
  expect((await context().messagePage([sent.id]))[0]!.links).toEqual([]);
});
