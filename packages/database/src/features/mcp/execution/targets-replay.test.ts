import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";

import { RepositoryContext } from "../../../core/repository-context";
import { requestFingerprint } from "../../../core/requests/once";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../errors";
import {
  actors,
  entities,
  entityActivity,
  idempotentRequests,
  messagingMessages,
  messagingParticipants,
  organizationApps,
  userAgents,
} from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { executeExternalTool } from "../../external-assistants/execution/execution";
import { externalAssistant } from "../../external-assistants/inbox/test-support";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { changeObjectFieldAvailability } from "../../objects/field-availability";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const { fixture } = executionFixture(f);
const transports = ["agent", "external"] as const;

async function tools(transport: (typeof transports)[number] = "agent") {
  if (transport === "agent") return (await fixture()).call;
  await f.verifyEmails();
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

async function leave(conversationId: string) {
  await f.db.update(messagingParticipants).set({ leftAt: new Date() }).where(
    and(
      eq(messagingParticipants.conversationId, conversationId),
      eq(messagingParticipants.actorEntityId, f.alice),
    ),
  );
}

for (const transport of transports) {
  test(`${transport} rejects People and record sets and clears on tasks and follow-ups`, async () => {
    const call = await tools(transport);
    const repos = f.forActor(f.alice);
    const projectId = (await repos.projects.create({ name: "Work" })).entityId;
    const sourceRecordId = (await repos.companies.createCompany({ name: "Client" })).entityId;
    const recordId = (await repos.tasks.create({ projectEntityId: projectId, title: "Original" }))
      .entityId;
    const people = crypto.randomUUID();
    const relation = crypto.randomUUID();
    await repos.relations.create({
      objectKey: "task",
      expectedSchemaVersion: 0,
      field: { id: people, name: "Reviewers", type: "actor", multiple: true },
    });
    await repos.relations.create({
      objectKey: "task",
      expectedSchemaVersion: 1,
      field: {
        id: relation,
        name: "Client",
        type: "record",
        targetObjectKey: "company",
        multiple: false,
      },
    });
    const set = { [people]: [f.bob], [relation]: [sourceRecordId] };
    const key = { objectKey: "task" as const, entityId: recordId };
    const saved = await repos.relations.patch({
      ...key,
      expectedSchemaVersion: 2,
      expectedVersion: 0,
      expectedValues: { [people]: [], [relation]: [] },
      set,
    });
    const before = await call("list_tasks", { projectId });
    for (const [id, ids] of Object.entries(set)) {
      const patches: WorkspaceApiRequest["input"][] = [{ set: { [id]: ids } }, { clear: [id] }];
      for (const patch of patches) {
        const extensions = { expectedSchemaVersion: 2, expectedVersion: 0, ...patch };
        const sources: WorkspaceApiRequest["input"][] = [{}, { sourceRecordId }];
        for (const source of sources) {
          expect(
            await rejection(
              call("create_tasks", {
                requestId: crypto.randomUUID(),
                records: [{ projectId, title: "Rejected", extensions, ...source }],
              }),
            ),
          ).toBeInstanceOf(ValidationError);
        }
        expect(
          await rejection(
            call("update_tasks", {
              requestId: crypto.randomUUID(),
              updates: [
                {
                  recordId,
                  changes: {
                    title: "Rejected",
                    extensions: { ...extensions, expectedVersion: saved.version },
                  },
                },
              ],
            }),
          ),
        ).toBeInstanceOf(ValidationError);
      }
    }
    expect(await call("list_tasks", { projectId })).toEqual(before);
    expect(await repos.relations.get(key)).toEqual(saved);
    expect(
      (await call("get_record", { recordId, includeMetadata: true })).metadata?.relations,
    ).toEqual(saved);
    await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
    const filtered = (await call("get_record", { recordId, includeMetadata: true })).metadata
      ?.relations;
    expect(filtered?.values[people]).toBeUndefined();
    expect(filtered?.values[relation]).toEqual(saved.values[relation]);
  });

  test(`${transport} rejects People patches and saved People IDs on contacts`, async () => {
    const call = await tools(transport);
    const repos = f.forActor(f.alice);
    const id = crypto.randomUUID();
    await repos.relations.create({
      objectKey: "contact",
      expectedSchemaVersion: 0,
      field: { id, name: "Reviewer", type: "actor", multiple: false },
    });
    const record = { displayName: "Customer" };
    const input = {
      requestId: crypto.randomUUID(),
      records: [{ ...record, extensions: { expectedSchemaVersion: 1, expectedVersion: 0 } }],
    };
    const saved = await call("create_contacts", input);
    const item = saved.records[0]!;
    expect(item.detail.extensions?.values).toEqual({});
    const key = eq(idempotentRequests.requestId, input.requestId);
    // A UUID array is structurally valid for multi-select. Check its field before returning it.
    const values = { [id]: [f.bob] };
    const extensions = { ...item.detail.extensions!, values };
    await f.db
      .update(idempotentRequests)
      .set({
        result: { records: [{ ...item, detail: { ...item.detail, extensions } }] },
      })
      .where(key);
    expect(await rejection(call("create_contacts", input))).toBeInstanceOf(AccessDeniedError);
    const patches: WorkspaceApiRequest["input"][] = [{ set: values }, { clear: [id] }];
    for (const patch of patches) {
      const extensions = { expectedSchemaVersion: 1, expectedVersion: 0, ...patch };
      const records = [{ ...record, extensions }];
      expect(
        await rejection(
          call("create_contacts", {
            requestId: crypto.randomUUID(),
            records,
          }),
        ),
      ).toBeInstanceOf(ValidationError);
      expect(
        await rejection(
          call("update_contacts", {
            requestId: crypto.randomUUID(),
            updates: [{ recordId: item.recordId, changes: { extensions } }],
          }),
        ),
      ).toBeInstanceOf(ValidationError);
      if (transport === "agent") {
        const pending = { ...input, records };
        await f.db
          .update(idempotentRequests)
          .set({
            fingerprint: requestFingerprint(mcpTools.create_contacts.input.parse(pending)),
            result: { approvalPending: crypto.randomUUID() },
          })
          .where(key);
        expect(await rejection(call("create_contacts", pending))).toBeInstanceOf(ValidationError);
      }
    }
  });

  test(`${transport} reads only open relation targets and cannot replay retired customer fields`, async () => {
    const call = await tools(transport);
    const ctx = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const repos = f.forActor(f.alice);
    const visible = (await repos.projects.create({ name: "Visible" })).entityId;
    const bob = f.forActor(f.bob);
    const hidden = (await bob.projects.create({ name: "Hidden" })).entityId;
    const grant = { entityId: hidden, actorEntityId: f.alice };
    await bob.permissions.grant({ ...grant, level: "view" });
    const archived = (await repos.projects.create({ name: "Archived" })).entityId;
    const field = crypto.randomUUID();
    const relation = crypto.randomUUID();
    await provisionExtensionFields(ctx, {
      objectKey: "company",
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [
        { id: field, name: "Region", type: "text", multiline: false },
        { id: relation, name: "Projects", type: "record", types: ["project"], multiple: true },
      ],
    });
    const input = {
      requestId: crypto.randomUUID(),
      records: [
        {
          name: "Example",
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: 0,
            set: { [field]: "West" },
          },
        },
      ],
    };
    const saved = await call("create_companies", input);
    const recordId = saved.records[0]!.recordId;
    // Simulate a stored call from a writer that admitted a non-scalar field.
    const unsafe = {
      ...input,
      records: [
        {
          ...input.records[0]!,
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: 0,
            clear: [relation],
          },
        },
      ],
    };
    const key = eq(idempotentRequests.requestId, input.requestId);
    const fingerprint = (value: typeof input | typeof unsafe) =>
      requestFingerprint(mcpTools.create_companies.input.parse(value));
    await f.db
      .update(idempotentRequests)
      .set({ fingerprint: fingerprint(unsafe) })
      .where(key);
    expect(await rejection(call("create_companies", unsafe))).toBeInstanceOf(AccessDeniedError);
    await f.db
      .update(idempotentRequests)
      .set({ fingerprint: fingerprint(input) })
      .where(key);
    await repos.relations.patch({
      objectKey: "company",
      entityId: recordId,
      expectedSchemaVersion: 1,
      expectedVersion: 1,
      expectedValues: { [relation]: [] },
      set: { [relation]: [visible, hidden, archived] },
    });
    await repos.projects.archive(archived);
    await bob.permissions.revoke(grant);
    const read = () => call("get_record", { recordId, includeMetadata: true });
    const result = await read();
    expect(result.metadata?.extensions?.values).toEqual({ [field]: "West" });
    expect(result.metadata?.relations?.values).toEqual({
      [relation]: [{ entityId: visible, entityType: "project", title: "Visible" }],
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(hidden);
    expect(serialized).not.toContain(archived);
    const edit = {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId,
          changes: {
            extensions: { expectedSchemaVersion: 1, expectedVersion: 2, clear: [field] },
          },
        },
      ],
    };
    const cleared = await call("update_companies", edit);
    expect(cleared.records[0]!.detail.extensions?.values).toEqual({});
    await f.db
      .update(userAgents)
      .set({ disabledApps: ["tasks"] })
      .where(eq(userAgents.userId, "alice"));
    const restricted = await read();
    expect(restricted.metadata?.extensions?.values).toEqual({});
    expect(restricted.metadata?.relations).toBeUndefined();
    expect(JSON.stringify(restricted)).not.toContain(visible);
    expect(await call("update_companies", edit)).toEqual(cleared);
    expect(await call("create_companies", input)).toEqual(saved);
    await changeObjectFieldAvailability(ctx, {
      objectKey: "company",
      fieldId: field,
      action: "retire",
      expectedSchemaVersion: 1,
    });
    expect(await rejection(call("create_companies", input))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(call("update_companies", edit))).toBeInstanceOf(AccessDeniedError);
  });

  test(`${transport} lookup reads lose the target title and ID when access is revoked`, async () => {
    const call = await tools(transport);
    const alice = f.forActor(f.alice);
    const bob = f.forActor(f.bob);
    const project = await bob.projects.create({ name: "Private launch" });
    const grant = { entityId: project.entityId, actorEntityId: f.alice };
    await bob.permissions.grant({ ...grant, level: "view" });
    const { entityId } = await alice.companies.createCompany({ name: "Client" });
    const objectKey = "company" as const;
    const referenceFieldId = crypto.randomUUID();
    const id = crypto.randomUUID();
    await alice.relations.create({
      objectKey,
      expectedSchemaVersion: 0,
      field: {
        id: referenceFieldId,
        name: "Work",
        type: "record",
        targetObjectKey: "project",
        multiple: false,
      },
    });
    await alice.relations.create({
      objectKey,
      expectedSchemaVersion: 1,
      field: { id, name: "Work name", type: "lookup", referenceFieldId, targetFieldId: "name" },
    });
    await alice.relations.patch({
      objectKey,
      entityId,
      expectedSchemaVersion: 2,
      expectedVersion: 0,
      expectedValues: { [referenceFieldId]: [] },
      set: { [referenceFieldId]: [project.entityId] },
    });
    const read = () => call("get_record", { recordId: entityId, includeMetadata: true });
    expect((await read()).metadata?.relations?.values[id]).toEqual({
      type: "lookup",
      values: ["Private launch"],
    });
    const patches: WorkspaceApiRequest["input"][] = [
      { set: { [id]: "Override" } },
      { clear: [id] },
    ];
    for (const patch of patches) {
      expect(
        await rejection(
          call("update_companies", {
            requestId: crypto.randomUUID(),
            updates: [
              {
                recordId: entityId,
                changes: { extensions: { expectedSchemaVersion: 2, expectedVersion: 1, ...patch } },
              },
            ],
          }),
        ),
      ).toBeInstanceOf(ValidationError);
    }
    await bob.permissions.revoke(grant);
    const serialized = JSON.stringify(await read());
    expect(serialized).not.toContain(project.entityId);
    expect(serialized).not.toContain("Private launch");
  });

  for (const scope of ["record", "container"] as const) {
    test(`${transport} subscription replay checks the saved ${scope} after a move or revocation`, async () => {
      const call = await tools(transport);
      const bob = f.forActor(f.bob);
      const project = await bob.projects.create({ name: "Original project" });
      const grant = { entityId: project.entityId, actorEntityId: f.alice };
      await bob.permissions.grant({ ...grant, level: "view" });
      const task = await bob.tasks.create({
        projectEntityId: project.entityId,
        title: "Original task",
      });
      const input = {
        requestId: crypto.randomUUID(),
        scope,
        recordId: task.entityId,
        instructions: "Report progress.",
      };
      const watch = await call("subscribe", input);
      const update = {
        requestId: crypto.randomUUID(),
        subscriptionId: watch.subscriptionId,
        instructions: "Report blockers.",
      };
      const saved = await call("update_subscription", update);
      expect(saved.record).toMatchObject(
        scope === "container"
          ? { recordId: project.entityId, title: "Original project" }
          : { recordId: task.entityId, title: "Original task" },
      );
      expect(await call("subscribe", input)).toEqual(watch);
      expect(await call("update_subscription", update)).toEqual(saved);
      if (scope === "container") {
        const destination = await bob.projects.create({ name: "Destination" });
        await bob.permissions.grant({ ...grant, entityId: destination.entityId, level: "view" });
        await bob.tasks.move(task.entityId, project.entityId, destination.entityId, null);
      }
      await bob.permissions.revoke(grant);
      if (scope === "container")
        expect((await f.forActor(f.alice).tasks.get(task.entityId)).title).toBe("Original task");
      expect(await rejection(call("update_subscription", update))).toBeInstanceOf(AccessDeniedError);
      expect(await rejection(call("subscribe", input))).toBeInstanceOf(AccessDeniedError);
    });
  }

  test(`${transport} subscription update replay checks the watched record's app`, async () => {
    const call = await tools(transport);
    const { project } = await contextConversation(f);
    const watch = await call("subscribe", {
      requestId: crypto.randomUUID(),
      scope: "record",
      recordId: project.entityId,
      instructions: "Report progress.",
    });
    const input = {
      requestId: crypto.randomUUID(),
      subscriptionId: watch.subscriptionId,
      instructions: "Report blockers.",
    };
    expect((await call("update_subscription", input)).record?.title).toBe("Launch");
    await f.db
      .update(organizationApps)
      .set({ enabled: false })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
    expect(await rejection(call("update_subscription", input))).toBeInstanceOf(AppDisabledError);
  });

  test(`${transport} subscription update replay checks private channel membership`, async () => {
    const call = await tools(transport);
    const { conversation } = await contextConversation(f);
    const watch = await call("subscribe", {
      requestId: crypto.randomUUID(),
      scope: "conversation",
      conversationId: conversation.id,
      instructions: "Report progress.",
    });
    const input = {
      requestId: crypto.randomUUID(),
      subscriptionId: watch.subscriptionId,
      instructions: "Report blockers.",
    };
    const saved = await call("update_subscription", input);
    expect(saved.conversation?.name).toBe("Private discussion");
    expect(await call("update_subscription", input)).toEqual(saved);
    await leave(conversation.id);
    expect(await rejection(call("update_subscription", input))).toBeInstanceOf(AccessDeniedError);
  });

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
