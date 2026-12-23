import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import { createInterface } from "@substrate/contracts/interfaces/definition";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import {
  entities,
  entityActivity,
  messagingMessages,
  messagingParticipants,
  organizationApps,
} from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { unexpectedFileReader } from "../../../testing/agent-work/tool-execution";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { executeExternalTool } from "../../external-assistants/execution/execution";
import { externalAssistant } from "../../external-assistants/inbox/test-support";
import { executeInterfaceCall } from "../../interfaces/calls";
import { interfacesRepository } from "../../interfaces/repository";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const { fixture } = executionFixture(f);
const transports = ["agent", "external", "interface"] as const;

async function tools(transport: (typeof transports)[number] = "agent") {
  if (transport === "agent") return (await fixture()).call;
  await f.verifyEmails();
  if (transport === "external") {
    const assistant = await externalAssistant(f);
    return async <K extends ServerToolName>(tool: K, input: WorkspaceApiRequest["input"]) =>
      // SAFETY: the result is parsed with the output schema registered for tool K.
      mcpTools[tool].output.parse(
        (
          await executeExternalTool(
            f.db,
            assistant.identity,
            { name: tool, input },
            { serverUrl: "https://api.example.test/" },
          )
        ).result,
      ) as McpOutput<K>;
  }
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "interfaces",
    enabled: true,
  });
  const board = await interfacesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  ).create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Replay",
      definition: { spec: { root: "page", elements: { page: { type: "Separator" } } } },
    }),
  );
  return async <K extends ServerToolName>(tool: K, input: WorkspaceApiRequest["input"]) =>
    // SAFETY: the result is parsed with the output schema registered for tool K.
    mcpTools[tool].output.parse(
      (
        await executeInterfaceCall(
          f.db,
          { userId: "alice", organizationId: f.orgA },
          { organizationId: f.orgA, interfaceId: board.entityId, version: 1, tool, input },
          unexpectedFileReader,
        )
      ).result,
    ) as McpOutput<K>;
}

async function leave(conversationId: string) {
  await f.db.update(messagingParticipants).set({ leftAt: new Date() }).where(
    and(
      eq(messagingParticipants.conversationId, conversationId),
      eq(messagingParticipants.actorEntityId, f.alice),
    ),
  );
}

for (const transport of transports) {
  for (const kind of ["task", "project"] as const) {
    for (const target of ["message", "record"] as const) {
      test(`${transport} ${kind} batch replay rechecks the second detail's linked ${target}`, async () => {
        const call = await tools(transport);
        const { repos, project, conversation, reply } = await contextConversation(f);
        const second = await repos.projects.create({ name: "Second" });
        const ids = kind === "project"
          ? [project.entityId, second.entityId]
          : await Promise.all([project.entityId, second.entityId].map(async (projectEntityId) =>
              (await repos.tasks.create({ projectEntityId, title: "Task" })).entityId,
            ));
        const hidden = await f.forActor(f.bob).projects.create({ name: "Private project" });
        await f.forActor(f.bob).permissions.grant({
          entityId: hidden.entityId,
          actorEntityId: f.alice,
          level: "view",
        });
        await call("link_records", {
          requestId: crypto.randomUUID(),
          recordId: ids[1]!,
          ...(target === "message" ? { messageId: reply.id } : { otherRecordId: hidden.entityId }),
        });
        const tool = kind === "task" ? "update_tasks" : "update_projects";
        const input = {
          requestId: crypto.randomUUID(),
          updates: ids.map((recordId) => ({ recordId, changes: { description: "Saved" } })),
        };
        const saved = await call(tool, input);
        if (target === "message")
          expect(saved.records[1]!.detail.linked.messages).toContainEqual(
            expect.objectContaining({ id: reply.id, text: "Specific detail" }),
          );
        else
          expect(saved.records[1]!.detail.linked.records).toContainEqual(
            expect.objectContaining({ id: hidden.entityId, title: "Private project" }),
          );
        const activity = await f.db
          .select()
          .from(entityActivity)
          .where(inArray(entityActivity.entityId, ids));
        expect(await call(tool, input)).toEqual(saved);
        if (target === "message") await leave(conversation.id);
        else await f.forActor(f.bob).permissions.revoke({
          entityId: hidden.entityId,
          actorEntityId: f.alice,
        });
        expect(await rejection(call(tool, input))).toBeInstanceOf(AccessDeniedError);
        expect(
          await f.db.select().from(entityActivity).where(inArray(entityActivity.entityId, ids)),
        ).toEqual(activity);
      });
    }
  }
}

for (const fixed of [false, true]) {
  test(`task replay checks ${fixed ? "the discussion root" : "the source"} outside the linked preview`, async () => {
    const call = await tools();
    const { project, conversation, root, reply, chat } = await contextConversation(f);
    const created = await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{
        projectId: project.entityId,
        title: "Sourced",
        sourceMessageId: reply.id,
        useSourceThreadAsDiscussion: fixed,
      }],
    });
    const taskId = created.records[0]!.recordId;
    const visible = await chat.createConversation({
      kind: "channel",
      name: "Visible discussion",
      private: true,
    });
    for (let index = 0; index < 5; index++) {
      const message = await chat.sendMessage(visible.id, `Visible ${index}`);
      await call("link_records", {
        requestId: crypto.randomUUID(),
        recordId: taskId,
        messageId: message.id,
      });
    }
    const input = {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: taskId, changes: { description: "Saved" } }],
    };
    const saved = await call("update_tasks", input);
    expect(saved.records[0]!.detail.source?.id).toBe(reply.id);
    expect(saved.records[0]!.detail.linked.messages).toHaveLength(5);
    expect(saved.records[0]!.detail.linked.messages.every((message) =>
      message.conversationId === visible.id,
    )).toBe(true);
    if (fixed) expect(saved.records[0]!.detail.discussion?.threadId).toBe(root.id);
    expect(await call("update_tasks", input)).toEqual(saved);
    if (fixed)
      await f.db
        .update(messagingMessages)
        .set({ deletedAt: new Date(), body: "" })
        .where(eq(messagingMessages.id, root.id));
    else await leave(conversation.id);
    expect(await rejection(call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
  });
}

test("task replay checks the linked task and the project named before that task moved", async () => {
  const call = await tools();
  const { repos, project } = await contextConversation(f);
  const own = await repos.tasks.create({ projectEntityId: project.entityId, title: "Own task" });
  const bob = f.forActor(f.bob);
  const privateProject = await bob.projects.create({ name: "Private project" });
  await bob.permissions.grant({
    entityId: privateProject.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const linked = await bob.tasks.create({
    projectEntityId: privateProject.entityId,
    title: "Private title",
  });
  await repos.tasks.addLink(own.entityId, "related_to", linked.entityId);
  const input = {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: own.entityId, changes: { description: "Saved" } }],
  };
  const saved = await call("update_tasks", input);
  expect(saved.records[0]!.detail.links[0]!.task).toMatchObject({
    id: linked.entityId,
    title: "Private title",
    project: { id: privateProject.entityId },
  });
  expect(await call("update_tasks", input)).toEqual(saved);
  await bob.permissions.revoke({ entityId: privateProject.entityId, actorEntityId: f.alice });
  expect(await rejection(call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
  await bob.permissions.grant({
    entityId: privateProject.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: linked.entityId, changes: { projectId: project.entityId } }],
  });
  await bob.permissions.revoke({ entityId: privateProject.entityId, actorEntityId: f.alice });
  expect(await rejection(call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
});

test("contact creation replay checks full affiliated companies in the second batch result", async () => {
  const call = await tools();
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Employer" });
  const input: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    records: [
      { displayName: "First" },
      { displayName: "Second", companyEntityId: company.entityId, title: "Buyer" },
    ],
  };
  const saved = await call("create_contacts", input);
  expect(saved.records[1]!.detail.record).toMatchObject({
    affiliations: [{ company: { entityId: company.entityId, name: "Employer" } }],
  });
  expect(await call("create_contacts", input)).toEqual(saved);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, company.entityId));
  expect(await rejection(call("create_contacts", input))).toBeInstanceOf(AccessDeniedError);
});

for (const update of [false, true]) {
  test(`interaction ${update ? "update" : "creation"} replay checks named participants in every batch result`, async () => {
    const call = await tools();
    const contacts = await call("create_contacts", {
      requestId: crypto.randomUUID(),
      records: [{ displayName: "First" }, { displayName: "Second" }],
    });
    const first = contacts.records[0]!.recordId;
    const second = contacts.records[1]!.recordId;
    const create = {
      requestId: crypto.randomUUID(),
      records: [first, second].map((id) => ({
        participants: [id],
        kind: "call",
        occurredAt: "2026-11-02T10:00:00Z",
        summary: "Discussed",
      })),
    };
    const created = await call("create_interactions", create);
    const tool = update ? "update_interactions" : "create_interactions";
    const input = update ? {
      requestId: crypto.randomUUID(),
      updates: created.records.map(({ recordId }) => ({
        recordId,
        changes: { summary: "Corrected" },
      })),
    } : create;
    const saved = await call(tool, input);
    expect(saved.records[1]!.detail.record.participants).toEqual([
      expect.objectContaining({ contactEntityId: second, name: "Second" }),
    ]);
    expect(await call(tool, input)).toEqual(saved);
    await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, second));
    expect(await rejection(call(tool, input))).toBeInstanceOf(AccessDeniedError);
  });
}

test("published interaction updates retain their summary audience after source access is lost", async () => {
  const call = await tools();
  const { conversation, reply } = await contextConversation(f);
  const contact = await f.forActor(f.alice).contacts.create({ displayName: "Customer" });
  const created = await call("create_interactions", {
    requestId: crypto.randomUUID(),
    records: [{
      participants: [contact.entityId],
      kind: "message",
      occurredAt: "2026-11-02T10:00:00Z",
      summary: "Published",
      sourceMessageId: reply.id,
    }],
  });
  const input = {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: created.records[0]!.recordId, changes: { summary: "Corrected" } }],
  };
  const saved = await call("update_interactions", input);
  await leave(conversation.id);
  expect(await call("update_interactions", input)).toEqual(saved);
});

test("company replay keeps plain published content and still checks nested knowledge input sources", async () => {
  const call = await tools();
  const repos = f.forActor(f.alice);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  const source = await repos.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date(),
    summary: "Evidence",
  });
  const create = {
    requestId: crypto.randomUUID(),
    records: [{ name: "First" }, { name: "Second" }],
  };
  const created = await call("create_companies", create);
  const companyId = created.records[1]!.recordId;
  await repos.links.create({ entityId: companyId, otherEntityId: source.entityId });
  const input = {
    requestId: crypto.randomUUID(),
    updates: [{
      recordId: companyId,
      changes: {
        knowledge: {
          expectedSummary: created.records[1]!.detail.record.summary,
          sources: [{ interactionId: source.entityId, expectedSummary: source.summary }],
          findings: [{
            text: "Sourced fact",
            status: "current",
            sourceInteractionIds: [source.entityId],
          }],
        },
      },
    }],
  };
  const saved = await call("update_companies", input);
  expect(saved.records[0]!.detail.record.summary).toContain("Sourced fact");
  expect(await call("update_companies", input)).toEqual(saved);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, source.entityId));
  expect(await rejection(call("update_companies", input))).toBeInstanceOf(AccessDeniedError);
  expect(await call("create_companies", create)).toEqual(created);
});
