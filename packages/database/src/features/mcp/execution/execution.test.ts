import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { OptionalAppId } from "@substrate/contracts/apps";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { organizationApps } from "../../../core/apps/schema";
import { requestFingerprint } from "../../../core/requests/once";
import { AccessDeniedError, AppDisabledError } from "../../../errors";
import { tasks, messagingConversations, messagingMessages } from "../../../schema";
import { idempotentRequests } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const { executeCommittedTool, executeAgentTool, trackedTransactions, turn, fixture } =
  executionFixture(f);

test("disabled app tools reject fresh calls and cached writes from stale sessions", async () => {
  const { call, project } = await fixture();
  const input = {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Remembered",
  };
  await call("create_task", input);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect(await rejection(call("create_task", input))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(call("list_projects", {}))).toBeInstanceOf(AppDisabledError);
  expect(await call("get_me", {})).toHaveProperty("actor");
});

test("a follow-up task checks the tasks and CRM apps before cached receipts", async () => {
  const { call, identity, project } = await fixture();
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const input = {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Follow up",
    sourceRecordId: account.record.entityId,
  };
  const created = await call("create_task", input);
  const { db, queries } = recordQueries();
  const replay = await executeAgentTool(db, identity, "create_task", input, turn);
  expect(replay.output.id).toBe(created.id);
  const receiptIndex = queries.findIndex((query) => query.includes('"idempotent_requests"'));
  expect(receiptIndex).toBeGreaterThan(0);
  const guards = queries.slice(0, receiptIndex);
  // The call's identity read gives the enabled apps for both guards: the tool's own app, and CRM
  // because the task follows up a record. Baseline: a separate apps read.
  expect(guards.filter((query) => query.includes('"organization_apps"'))).toHaveLength(1);
  expect(guards.filter((query) => query.startsWith('select "app_id"'))).toEqual([]);
  const setApp = (app: OptionalAppId, enabled: boolean) =>
    f.db
      .update(organizationApps)
      .set({ enabled })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, app)));
  for (const app of ["tasks", "crm"] as const) {
    await setApp(app, false);
    for (const requestId of [input.requestId, crypto.randomUUID()]) {
      queries.length = 0;
      expect(
        await rejection(
          executeAgentTool(db, identity, "create_task", { ...input, requestId }, turn),
        ),
      ).toBeInstanceOf(AppDisabledError);
      expect(queries.some((query) => query.includes('"idempotent_requests"'))).toBe(false);
    }
    await setApp(app, true);
  }
});

// Audited read-only tools on read-only connections use none: see turn.test.ts.
test("MCP calls on the main database use one transaction and raw validation opens none", async () => {
  const { identity } = await fixture();
  const tracked = trackedTransactions();
  const result = await executeCommittedTool(tracked.db, identity, "get_me", {}, turn);
  expect(result.result.tool).toBe("get_me");
  expect(tracked.count()).toBe(1);
  expect(result.hints).toEqual([]);
  const invalid = trackedTransactions();
  expect(
    await rejection(executeAgentTool(invalid.db, identity, "get_record", {}, turn)),
  ).toBeInstanceOf(Error);
  expect(invalid.count()).toBe(0);
});

test("MCP writes roll back with their transaction", async () => {
  const { identity, project, human } = await fixture();
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Atomic discussion",
  });
  const conversationId = await f.forActor(f.alice).tasks.ensureDiscussion(task.entityId);
  const root = await human.sendMessage(conversationId, "Question");
  const input = {
    to: {
      recordId: task.entityId,
      threadId: root.id,
    },
    body: "Answers in the discussion",
    requestId: crypto.randomUUID(),
  };
  const tracked = trackedTransactions(true);
  expect(await rejection(executeCommittedTool(tracked.db, identity, "reply", input, turn))).toBe(
    tracked.failure,
  );
  expect((await f.db.select().from(messagingConversations)).map((row) => row.id)).toEqual([
    conversationId,
  ]);
  expect((await f.db.select().from(messagingMessages)).map((row) => row.id)).toEqual([root.id]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});

test("concurrent identical MCP requests commit one task and one receipt", async () => {
  const { identity, project } = await fixture();
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Once" };
  const results = await Promise.all([
    executeCommittedTool(f.db, identity, "create_task", input, turn),
    executeCommittedTool(f.db, identity, "create_task", input, turn),
  ]);
  expect(results[0]!.result.output).toEqual(results[1]!.result.output);
  expect(await f.db.select().from(tasks)).toHaveLength(1);
  const receipts = await f.db.select().from(idempotentRequests);
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({
    operation: "create_task",
    fingerprint: requestFingerprint(mcpTools.create_task.input.parse(input)),
  });
});

test("cached tool output must still pass its output schema", async () => {
  const { identity, project } = await fixture();
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Once" };
  await executeCommittedTool(f.db, identity, "create_task", input, turn);
  await f.db.update(idempotentRequests).set({ result: sql`'{}'::jsonb` });
  expect(
    await rejection(executeCommittedTool(f.db, identity, "create_task", input, turn)),
  ).toBeInstanceOf(Error);
  expect(await f.db.select().from(tasks)).toHaveLength(1);
});

test("get_me returns the agent, its owner's actor and the organization", async () => {
  const { actor, call } = await fixture();
  expect(await call("get_me", {})).toEqual({
    actor: { id: actor.entityId, name: "Research", type: "agent" },
    owner: { id: f.alice, name: "Alice" },
    organization: { id: f.orgA, name: "A" },
  });
});

test("name search pages with a cursor bound to its query", async () => {
  const { call, createTask } = await fixture();
  for (const title of ["Launch one", "Launch two", "Launch three"]) await createTask({ title });
  const input = { query: "Launch", match: "name", type: "task", limit: 2 };
  const first = await call("search", input);
  expect(first.items).toHaveLength(2);
  const second = await call("search", { ...input, cursor: first.nextCursor });
  expect(second.items).toHaveLength(1);
  expect(second.nextCursor).toBeNull();
  expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(3);
  expect(
    await rejection(call("search", { ...input, query: "Other", cursor: first.nextCursor })),
  ).toMatchObject({ message: expect.stringContaining("cursor") });
});

test("reply resolves the agent once and does not re-authenticate inside messaging", async () => {
  const { human, identity } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const root = await human.sendMessage(channel.id, "Question");
  const { db, queries } = recordQueries();
  const input = {
    requestId: crypto.randomUUID(),
    body: "Agent note",
    to: { conversationId: channel.id, threadId: root.id },
  };
  const sent = await executeCommittedTool(db, identity, "reply", input, turn);
  expect(
    (await human.listMessages(channel.id, root.id)).find(
      (item) => item.id === sent.result.output.messageId,
    )?.authorType,
  ).toBe("agent");
  const identityReads = () => queries.filter((query) => query.includes('from "user"'));
  expect(identityReads()).toHaveLength(1);
  const conversationHint: RealtimeHint = {
    audience: realtimeKeys.conversation(channel.id),
    domain: "messaging",
    scope: "messages",
    messageId: sent.result.output.messageId,
    threadId: root.id,
  };
  expect(sent.hints).toContainEqual(conversationHint);
  queries.length = 0;
  const replay = await executeCommittedTool(db, identity, "reply", input, turn);
  expect(replay.result.output).toEqual(sent.result.output);
  expect(replay.hints).toEqual([conversationHint]);
  expect(identityReads()).toHaveLength(1);
});

test("read and write tools take no row locks", async () => {
  const { identity, project } = await fixture();
  const { db, queries } = recordQueries();
  await executeAgentTool(db, identity, "list_projects", {}, turn);
  await executeAgentTool(db, identity, "get_record", { recordId: project.entityId }, turn);
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Task" };
  await executeAgentTool(db, identity, "create_task", input, turn);
  expect(queries.some((query) => /for (no key )?(update|share)/i.test(query))).toBe(false);
});

test("failed source validation rolls back task creation; foreign owners and organizations cannot impersonate agents", async () => {
  const { identity, project, createTask } = await fixture();
  const before = (await f.forActor(f.alice).tasks.list(project.entityId)).length;
  expect(
    await rejection(createTask({ title: "No", sourceMessageId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await f.forActor(f.alice).tasks.list(project.entityId)).length).toBe(before);
  expect(
    await rejection(
      executeAgentTool(f.db, { ...identity, userId: "bob" }, "list_projects", {}, turn),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      executeAgentTool(f.db, { ...identity, organizationId: f.orgB }, "list_projects", {}, turn),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});
