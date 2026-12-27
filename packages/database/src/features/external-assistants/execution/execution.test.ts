import type { McpOutput } from "@substrate/contracts/agent-tools/tools";
import { coreAppIds } from "@substrate/contracts/apps";
import {
  EXTERNAL_GUIDANCE_VERSION,
  externalRulesSkillName,
} from "@substrate/contracts/external-assistants/guidance";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { BillingRequiredError } from "../../../core/billing/access";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../errors";
import {
  entities,
  idempotentRequests,
  member,
  messagingMessages,
  notificationPreferences,
  organizationApps,
  organizationBilling,
  workspaceTasks,
  userAgents,
} from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { externalInboxItems } from "../inbox/inbox.schema";
import { assistantDm, externalAssistant } from "../inbox/test-support";
import { pollingOnly, skill, type ReceivingTools } from "./direct";
import {
  executeExternalTool,
  type ExternalToolArguments,
  type ExternalToolResult,
} from "./execution";
import { describe, expect, test } from "bun:test";
import { and, asc, eq } from "drizzle-orm";

test("without signal URLs, configure_receiving tells the assistant to poll", async () => {
  expect(await pollingOnly({})).toEqual({
    signalUrl: null,
    signalUrlStatus: "missing",
    pollAfterSeconds: 60,
    nextStep: null,
  });
  expect(await pollingOnly({ signalUrl: true })).toMatchObject({
    signalUrl: null,
    nextStep: expect.stringContaining("get_inbox"),
  });
});

test("get_skill returns a skill and names the valid skills for an unknown one", () => {
  const rules = skill({ name: externalRulesSkillName }, [...coreAppIds]);
  expect(rules).toMatchObject({ name: "substrate-rules", version: EXTERNAL_GUIDANCE_VERSION });
  expect(rules.content.length).toBeGreaterThan(0);
  expect(() => skill({ name: "missing-skill" }, [...coreAppIds])).toThrow(ValidationError);
  expect(() => skill({ name: "missing-skill" }, [...coreAppIds])).toThrow("substrate-rules");
});

describe("external tool execution", () => {
  const f = setupDatabase();

  type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

  async function call<T = ExternalToolResult>(
    assistant: Assistant | Assistant["identity"],
    name: string,
    input: ExternalToolArguments,
    receiving?: ReceivingTools,
  ) {
    const identity = "identity" in assistant ? assistant.identity : assistant;
    // SAFETY: each test names the tool whose output it reads.
    return (await executeExternalTool(f.db, identity, { name, input }, { serverUrl, receiving }))
      .result as T;
  }

  const serverUrl = "https://api.example.test/";

  test("generic reads and search honor the assistant's current app settings", async () => {
    const assistant = await externalAssistant(f);
    const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
    const company = (
      await call<McpOutput<"create_companies">>(assistant, "create_companies", {
        requestId: crypto.randomUUID(),
        records: [{ name: "Launch Co" }],
      })
    ).records[0]!;
    const read = { recordId: project.entityId, includeMetadata: true };
    expect(await call(assistant, "get_records", read)).toHaveProperty("metadata.project");
    const restricted = { ...assistant.identity, disabledApps: ["tasks" as const] };
    expect(await rejection(call(restricted, "get_records", read))).toBeInstanceOf(AppDisabledError);
    await f.db
      .update(userAgents)
      .set({ disabledApps: ["tasks"] })
      .where(eq(userAgents.id, assistant.id));
    expect(await rejection(call(assistant, "get_records", read))).toBeInstanceOf(AppDisabledError);
    expect(
      await call(assistant, "get_records", { ...read, recordId: company.recordId }),
    ).toHaveProperty("metadata");
    const hits = await call<McpOutput<"search">>(assistant, "search", { query: "Launch" });
    expect(hits.items.map((hit) => hit.id)).toEqual([company.recordId]);
  });

  test("a locked workspace refuses external reads, writes and replayed calls", async () => {
    const assistant = await externalAssistant(f);
    const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
    const input = {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.entityId, title: "Follow up" }],
    };
    const created = await call<McpOutput<"create_tasks">>(assistant, "create_tasks", input);
    await f.db.insert(organizationBilling).values({
      organizationId: f.orgA,
      trialEndsAt: new Date(0),
      complimentary: false,
      complimentaryUntil: null,
      subscriptionStatus: null,
    });
    for (const [name, raw] of [
      ["get_inbox", {}],
      ["create_tasks", input],
      ["create_tasks", { ...input, requestId: crypto.randomUUID() }],
    ] as const)
      expect(await rejection(call(assistant, name, raw))).toBeInstanceOf(BillingRequiredError);
    const tasks = workspaceTasks(f.orgA);
    expect(await f.db.select({ id: tasks.entityId }).from(tasks)).toEqual([
      { id: created.records[0]!.recordId },
    ]);
  });

  test("a server write runs as the assistant's actor with its owner's access, once per requestId", async () => {
    const assistant = await externalAssistant(f);
    const project = await f.forActor(f.bob).projects.create({ name: "Bob's" });
    const input = {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.entityId, title: "Follow up" }],
    };
    expect(await rejection(call(assistant, "create_tasks", input))).toBeInstanceOf(
      AccessDeniedError,
    );
    await f.forActor(f.bob).permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.alice,
      level: "edit",
    });
    const created = await call<McpOutput<"create_tasks">>(assistant, "create_tasks", input);
    const [entity] = await f.db
      .select()
      .from(entities)
      .where(eq(entities.entityId, created.records[0]!.recordId));
    expect(entity).toMatchObject({ createdByActorEntityId: assistant.actorId, originTurnId: null });
    expect(await call(assistant, "create_tasks", input)).toEqual(created);
    const tasks = workspaceTasks(f.orgA);
    expect(await f.db.select({ id: tasks.entityId }).from(tasks)).toEqual([
      { id: created.records[0]!.recordId },
    ]);
    expect(
      await f.db
        .select({
          actor: idempotentRequests.actorEntityId,
          operation: idempotentRequests.operation,
        })
        .from(idempotentRequests),
    ).toEqual([{ actor: assistant.actorId, operation: "create_tasks" }]);
  });

  test("update_agent edits only the owner's harness agents in this workspace", async () => {
    const assistant = await externalAssistant(f);
    const writer = await ownedAgent(f, "alice", "Writer");
    const otherOwner = await ownedAgent(f, "bob", "Editor");
    const elsewhere = await ownedAgent(f, "alice", "Elsewhere", f.orgB);
    const input = {
      requestId: crypto.randomUUID(),
      agentId: writer.agentId,
      instructions: "Cite sources.",
    };
    for (const agentId of [assistant.id, otherOwner.agentId, elsewhere.agentId]) {
      const denied = { ...input, requestId: crypto.randomUUID(), agentId };
      expect(await rejection(call(assistant, "update_agent", denied))).toBeInstanceOf(
        AccessDeniedError,
      );
    }
    const updated = await call(assistant, "update_agent", input);
    expect(updated).toMatchObject({ id: writer.agentId, name: "Writer" });
    expect(await call(assistant, "update_agent", input)).toEqual(updated);
    const [saved] = await f.db.select().from(userAgents).where(eq(userAgents.id, writer.agentId));
    expect(saved?.instructions).toBe(input.instructions);
  });

  test("a retried reply returns the stored message and posts nothing new", async () => {
    const assistant = await externalAssistant(f);
    const dm = await assistantDm(f, assistant);
    const root = await f.messaging("alice").sendMessage(dm.id, "Draft the notes");
    const input = {
      requestId: crypto.randomUUID(),
      to: { conversationId: dm.id, threadId: root.id },
      body: "Here they are",
    };
    const posted = await call<ExternalToolOutput<"reply">>(assistant, "reply", input);
    expect(await call(assistant, "reply", input)).toEqual(posted);
    const replies = await f.db
      .select({ id: messagingMessages.id })
      .from(messagingMessages)
      .where(eq(messagingMessages.authorActorEntityId, assistant.actorId));
    expect(replies).toEqual([{ id: posted.messageId }]);
  });

  test("the first answered item tells the owner's clients once, so the setup checklist updates", async () => {
    const assistant = await externalAssistant(f);
    const dm = await assistantDm(f, assistant);
    const messaging = f.messaging("alice");
    await messaging.sendMessage(dm.id, "First");
    await messaging.sendMessage(dm.id, "Second");
    const items = await f.db
      .select({ id: externalInboxItems.id })
      .from(externalInboxItems)
      .where(eq(externalInboxItems.assistantId, assistant.id))
      .orderBy(asc(externalInboxItems.id));
    const answer = async (itemId: string) => {
      const committed = await executeExternalTool(
        f.db,
        assistant.identity,
        { name: "reply", input: { requestId: crypto.randomUUID(), itemId, body: "Done" } },
        { serverUrl },
      );
      const settings = { audience: realtimeKeys.user("alice"), domain: "agents" };
      return committed.hints.filter((hint) => Bun.deepEquals(hint, settings));
    };
    expect(await answer(items[0]!.id)).toHaveLength(1);
    // The assistant is already verified: a later reply changes nothing the owner's settings show.
    expect(await answer(items[1]!.id)).toHaveLength(0);
  });

  test("tools the external policy denies are refused with their reason, before they write", async () => {
    const assistant = await externalAssistant(f);
    const denied = {
      create_agent: "home desktop and runtime",
      create_routine: "The assistant's own platform schedules its work",
      wake_me: "The assistant's own platform schedules its work",
      upload_file: "create_upload",
      list_my_work: "get_inbox",
    };
    for (const [name, reason] of Object.entries(denied)) {
      const error = await rejection(call(assistant, name, {}));
      expect(error).toBeInstanceOf(ValidationError);
      expect(error.message).toStartWith(`${name} is not available to external assistants.`);
      expect(error.message).toContain(reason);
    }
    expect(await f.db.select().from(idempotentRequests)).toEqual([]);
  });

  test("a tool of an app that is off for the organization or for the assistant is refused", async () => {
    const assistant = await externalAssistant(f);
    const project = await f.forActor(f.alice).projects.create({ name: "Work" });
    const input = {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.entityId, title: "Task" }],
    };
    await f.db
      .update(organizationApps)
      .set({ enabled: false })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
    expect(await rejection(call(assistant, "list_tasks", {}))).toBeInstanceOf(AppDisabledError);
    // The app check comes first: invalid input to a disabled app's tool still reports the app.
    expect(await rejection(call(assistant, "list_tasks", { projectId: 42 }))).toBeInstanceOf(
      AppDisabledError,
    );
    await f.db
      .update(organizationApps)
      .set({ enabled: true })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
    const withoutTasks = { ...assistant.identity, disabledApps: ["tasks" as const] };
    await f.db
      .update(userAgents)
      .set({ disabledApps: ["tasks"] })
      .where(eq(userAgents.id, assistant.id));
    for (const attempt of [input, { title: 42 }])
      expect(await rejection(call(withoutTasks, "create_tasks", attempt))).toBeInstanceOf(
        AppDisabledError,
      );
    expect(await f.db.select().from(workspaceTasks(f.orgA))).toEqual([]);
    const overview = await call<ExternalToolOutput<"get_overview">>(
      withoutTasks,
      "get_overview",
      {},
    );
    expect(overview.enabledApps).toEqual([...coreAppIds]);
  });

  test("an assistant whose owner left the workspace is refused", async () => {
    const assistant = await externalAssistant(f);
    await f.db.delete(member).where(eq(member.id, "alice-a"));
    expect(await rejection(call(assistant, "get_overview", {}))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(call(assistant, "list_projects", {}))).toBeInstanceOf(AccessDeniedError);
  });

  test("get_overview names the assistant, its owner, the workspace, apps, guidance and time", async () => {
    const assistant = await externalAssistant(f);
    const overview = await call<ExternalToolOutput<"get_overview">>(assistant, "get_overview", {});
    expect(overview).toEqual({
      assistant: {
        id: assistant.id,
        name: "Muse",
        provider: "muse",
        actorId: assistant.actorId,
        // From the server's configured base URL, joined with one slash.
        mcpUrl: `https://api.example.test/mcp/a/${assistant.id}`,
      },
      owner: { actorId: f.alice, name: "Alice" },
      organization: { id: f.orgA, name: "A" },
      enabledApps: [...coreAppIds, "tasks"],
      guidanceVersion: EXTERNAL_GUIDANCE_VERSION,
      receiving: { signalUrl: "missing" },
      time: { utc: expect.any(String), ownerTimezone: null },
    });
    await f.db
      .insert(notificationPreferences)
      .values({ userId: "alice", timeZone: "Europe/Berlin" });
    const receiving: ReceivingTools = {
      status: async () => "active",
      configure: () => Promise.reject(new Error("Not called")),
    };
    expect(
      await call<ExternalToolOutput<"get_overview">>(assistant, "get_overview", {}, receiving),
    ).toMatchObject({
      receiving: { signalUrl: "active" },
      time: { ownerTimezone: "Europe/Berlin" },
    });
  });

  test("an unknown tool name points the assistant to search", async () => {
    const assistant = await externalAssistant(f);
    const error = await rejection(call(assistant, "make_coffee", {}));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("search");
  });
});
