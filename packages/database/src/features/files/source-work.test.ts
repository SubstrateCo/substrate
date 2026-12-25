import { RepositoryContext } from "../../core/repository-context";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { messageEntityReferences } from "../context/schema";
import { createContextService } from "../context/service";
import { queryTaskDetail } from "../tasks/queries/queries";
import { createAttachmentRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("attachment changes check the task and project archives in the access read", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Files" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Report" });
  const { db, queries } = recordQueries();
  const files = createAttachmentRepository(
    new RepositoryContext(db, { userId: "alice", organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const denied = async (message: string) => {
    queries.length = 0;
    expect(await rejection(files.remove(task.entityId, crypto.randomUUID()))).toMatchObject({
      constructor: ValidationError,
      message,
    });
    expect(queries.filter((query) => selectsFrom(query, "entities"))).toHaveLength(1);
  };
  await alice.projects.archive(project.entityId);
  await denied("Restore the project first.");
  await alice.projects.restore(project.entityId);
  await alice.tasks.setArchived(task.entityId, true);
  await alice.projects.archive(project.entityId);
  await denied("Restore the archived record first.");
});

test("task source files do not hydrate descriptions or count unrelated subtasks", async () => {
  await f.verifyEmails();
  const identity = { userId: "alice", organizationId: f.orgA };
  const chat = createAcceptedMessagingService(f.db, identity);
  const channel = await chat.createConversation({ kind: "channel", name: "Source", private: true });
  const fileId = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id: fileId,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename: "report.txt",
    contentType: "text/plain",
    size: 10,
    objectKey: `test/${fileId}`,
    sha256: "test",
  });
  const message = await chat.sendMessage(channel.id, "Report", undefined, undefined, [fileId]);
  const a = f.forActor(f.alice);
  const project = await a.projects.create({ name: "Fixes" });
  const task = await createContextService(f.db, identity).createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: message.id,
    projectEntityId: project.entityId,
    title: "Fix",
    description: "Large task description. ".repeat(3000),
  });
  for (let i = 0; i < 20; i++)
    await a.tasks.create({
      projectEntityId: project.entityId,
      parentTaskEntityId: task.entityId,
      title: `Subtask ${i}`,
    });
  const recorded = recordQueries();
  const files = createAttachmentRepository(
    new RepositoryContext(recorded.db, { ...identity, actorEntityId: f.alice }),
  );
  const target = { taskEntityId: task.entityId, projectEntityId: project.entityId };
  const result = await files.listTaskSource(target);
  expect(result.source).toEqual({ conversationId: channel.id, messageId: message.id });
  expect(result.attachments.map((file) => file.fileId)).toEqual([fileId]);
  // Re-execute the recorded reads to measure decoded database data, not HTTP or wire bytes.
  const statements = recorded.queries.map((query, i) => ({
    query,
    parameters: recorded.parameters[i]!,
  }));
  let bytes = 0;
  let taskRows = 0;
  for (const { query, parameters } of statements) {
    // SAFETY: these are the unchanged parameters recorded for this exact read.
    const rows = await f.db.$client.unsafe(query, parameters as never[]);
    bytes += Buffer.byteLength(JSON.stringify(rows));
    taskRows += rowsVisited(
      await explainAnalyze(query, parameters),
      (node) => node["Relation Name"] === "tasks",
    );
  }
  console.log("TASK_SOURCE_WORK", { statements: statements.length, bytes, taskRows });
  expect(statements.length).toBeLessThanOrEqual(3);
  expect(bytes).toBeLessThan(2048);
  // A small table may use one sequential scan for the task's location, but not another
  // scan to count its children or hydrate its detail.
  expect(taskRows).toBeLessThanOrEqual(21);
  expect(
    await rejection(files.listTaskSource({ ...target, projectEntityId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("source files keep the earliest visible source and deny unreadable tasks", async () => {
  await f.verifyEmails();
  const identity = { userId: "alice", organizationId: f.orgA };
  const chat = createAcceptedMessagingService(f.db, identity);
  const hidden = await chat.createConversation({ kind: "channel", name: "Private", private: true });
  const visible = await chat.createConversation({ kind: "channel", name: "Public" });
  const first = await chat.sendMessage(hidden.id, "Earlier private source");
  const second = await chat.sendMessage(visible.id, "Visible source");
  const a = f.forActor(f.alice);
  const project = await a.projects.create({ name: "Shared" });
  const task = await a.tasks.create({ projectEntityId: project.entityId, title: "Task" });
  await f.db.insert(messageEntityReferences).values(
    [first, second].map((message, i) => ({
      organizationId: f.orgA,
      conversationId: message.conversationId,
      messageId: message.id,
      entityId: task.entityId,
      entityType: "task" as const,
      purpose: "source" as const,
      createdByActorEntityId: f.alice,
      createdAt: new Date(`200${i}-01-01Z`),
    })),
  );
  const target = { taskEntityId: task.entityId, projectEntityId: project.entityId };
  const ctx = (actorEntityId: string, userId: string) =>
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId });
  const alice = ctx(f.alice, "alice");
  const bob = ctx(f.bob, "bob");
  expect((await createAttachmentRepository(alice).listTaskSource(target)).source).toEqual({
    conversationId: hidden.id,
    messageId: first.id,
  });
  expect(await rejection(createAttachmentRepository(bob).listTaskSource(target))).toBeInstanceOf(
    AccessDeniedError,
  );
  await a.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await createAttachmentRepository(bob).listTaskSource(target)).source).toEqual({
    conversationId: visible.id,
    messageId: second.id,
  });
  const full = await queryTaskDetail(alice, identity, await a.tasks.get(task.entityId));
  expect(full.source).toEqual({
    id: first.id,
    conversationId: hidden.id,
    threadId: null,
  });
  expect(full.detail).toMatchObject({
    projectName: "Shared",
    parent: null,
    subtaskCount: 0,
  });
});
